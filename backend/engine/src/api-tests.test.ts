import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyzeFile } from "@testingtool/analyzer";
import { assembleTestFile, writeTestsPrompt } from "@testingtool/generator";
import { describe, expect, it } from "vitest";
import { apiRoutes, apiTools, pastedPackages } from "./api-tests.ts";
import { DockerSession } from "./session.ts";
import { toCommonJs } from "./to-commonjs.ts";

const FILE = "users-api.js";
const SOURCE = readFileSync(path.resolve(import.meta.dirname, "../../../examples", FILE), "utf8");
const BOTH = { testKinds: ["unit" as const, "api" as const] };

describe("API tests", () => {
  it("are written for Express routes, only when the run asks for them", () => {
    const units = analyzeFile(FILE, SOURCE);
    expect(apiRoutes(SOURCE, units, BOTH).map((u) => u.name)).toEqual(["GET /users", "GET /users/:id", "POST /users", "DELETE /users/:id"]);
    expect(apiRoutes(SOURCE, units, { testKinds: ["unit"] })).toEqual([]); // the evaluation
    expect(apiTools("sum.js", "module.exports = (a, b) => a + b;", BOTH)).toEqual([]);
  });

  it("the prompt lists what each route promises, and a unit-only prompt is unchanged", () => {
    const units = analyzeFile(FILE, SOURCE);
    const base = { fileName: FILE, source: SOURCE, units, uncoveredLines: [], existingTestNames: [], maxTests: 6 };
    expect(writeTestsPrompt({ ...base, api: { routes: ["GET /users/:id"] } }).input).toContain("404 with { error } when there is no such user");
    expect(writeTestsPrompt(base).input).not.toContain("supertest");
    expect(assembleTestFile(FILE, [{ name: "a", body: "x" }]).content).not.toContain("supertest");
  });

  it("finds the npm packages pasted code needs", () => {
    expect(pastedPackages(`const e = require("express"); const fs = require('node:fs'); const p = require("path");\nimport x from "@scope/pkg/sub";\nimport { y } from "./local.js";`)).toEqual(["@scope/pkg", "express"]);
  });

  it("imports of packages in pasted code become require() without moving a line", () => {
    const esm = `import path, { join as j } from "path";\nimport {\n  sep,\n} from "node:path";\nexport const f = () => [path.sep === sep, j("a", "b") === path.join("a", "b")];\n`;
    const cjs = toCommonJs(esm);
    expect(cjs.split("\n")).toHaveLength(esm.split("\n").length);
    expect(cjs.split("\n")[4]).toContain("const f =");
    const mod = { exports: {} as { f: () => boolean[] } };
    new Function("module", "require", cjs)(mod, () => path);
    expect(mod.exports.f()).toEqual([true, true]);
  });
});

describe.skipIf(!process.env["TT_SLOW"])("API tests in the real sandbox", () => {
  const run = async (code: string) => {
    const session = new DockerSession({ source: { kind: "paste", fileName: FILE, code: toCommonJs(code) }, targetFile: FILE, image: "node:22-slim", trust: "user", tools: ["supertest@7"] });
    try {
      await session.prepare();
      const r = await session.run(assembleTestFile(FILE, [
        { name: "list", body: "const res = await request(app).get('/users').expect(200); assert.ok(Array.isArray(res.body));" },
        { name: "missing user", body: "await request(app).get('/users/999').expect(404);" },
      ], undefined, { routes: ["GET /users"] }));
      return r.reportFound ? r.cases.map((c) => [c.title, c.outcome, c.message]) : r.stderrTail;
    } finally {
      await session.dispose();
    }
  };
  const expected = [["list", "passed", undefined], ["missing user", "failed", 'expected 404 "Not Found", got 200 "OK"']];

  it("an app that only calls listen()", async () => expect(await run(SOURCE)).toEqual(expected), 180_000);
  it("an exported router, written with import/export", async () => {
    const router = SOURCE.replace('const express = require("express");', 'import express, { Router } from "express";').replace("const app = express();", "const app = Router();").replace("app.listen(3000);", "export default app;");
    expect(await run(router)).toEqual(expected);
  }, 180_000);
});
