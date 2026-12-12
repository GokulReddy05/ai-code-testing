/**
 * Real Docker checks of the sandbox guarantees. Skipped when Docker is not running.
 * The Express bug test is slow (~1–2 min) and only runs with TT_SLOW=1.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createWorkspace,
  disposeWorkspace,
  dockerAvailable,
  fileExists,
  install,
  readFile,
  runInSandbox,
  runMocha,
  writeFiles,
  type Workspace,
} from "./index.ts";

const DOCKER = dockerAvailable();
const OLD_NODE = "node:8"; // what BugsJS Express needs
const NEW_NODE = "node:22-slim";

const workspaces: Workspace[] = [];
const tempDirs: string[] = [];

/** A host folder with the given files, copied into a fresh workspace. */
async function workspaceWith(image: string, files: Record<string, string>): Promise<Workspace> {
  const dir = mkdtempSync(path.join(tmpdir(), "tt-fixture-"));
  tempDirs.push(dir);
  for (const [p, content] of Object.entries(files)) writeFileSync(path.join(dir, p), content);
  const ws = await createWorkspace({ image, sourceDir: dir });
  workspaces.push(ws);
  return ws;
}

afterAll(async () => {
  await Promise.all(workspaces.map(disposeWorkspace));
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(!DOCKER)("sandbox guarantees (real Docker)", () => {
  beforeAll(() => {
    for (const image of [OLD_NODE, NEW_NODE]) execFileSync("docker", ["pull", "-q", image], { stdio: "ignore" });
  });

  it("user code cannot reach the network", async () => {
    const ws = await workspaceWith(NEW_NODE, { "package.json": "{}" });
    const probe = `
      const net = require('net');
      const s = net.connect(80, '1.1.1.1', () => process.exit(0));
      s.on('error', () => process.exit(3));
      setTimeout(() => process.exit(4), 5000);`;
    const r = await runInSandbox(ws, ["node", "-e", probe], { timeoutMs: 60_000 });
    expect(r.exitCode).toBe(3); // connection refused: there is no network at all
  });

  it("a secret on the host is invisible inside the container", async () => {
    process.env["GEMINI_API_KEY"] = "secret-that-must-not-leak";
    try {
      const ws = await workspaceWith(NEW_NODE, { "package.json": "{}" });
      const r = await runInSandbox(ws, ["node", "-e", "process.stdout.write(String(Object.keys(process.env).filter(k => /GEMINI|KEY|TOKEN|SECRET/.test(k))))"]);
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toBe("");
    } finally {
      delete process.env["GEMINI_API_KEY"];
    }
  });

  it("pasted code's postinstall script does NOT run; a benchmark's does", async () => {
    const pkg = JSON.stringify({
      name: "evil",
      version: "1.0.0",
      scripts: { postinstall: "node -e \"require('fs').writeFileSync('PWNED','x')\"" },
    });
    const userWs = await workspaceWith(NEW_NODE, { "package.json": pkg });
    const u = await install(userWs, { trust: "user" });
    expect(u.ok).toBe(true);
    expect(u.command).toContain("--ignore-scripts");
    expect(await fileExists(userWs, "PWNED")).toBe(false);

    const benchWs = await workspaceWith(NEW_NODE, { "package.json": pkg });
    expect((await install(benchWs, { trust: "benchmark" })).ok).toBe(true);
    expect(await fileExists(benchWs, "PWNED")).toBe(true); // positive control: the script is real
  });

  it("an endless loop is killed by the time limit and the container is gone", async () => {
    const ws = await workspaceWith(NEW_NODE, { "package.json": "{}" });
    const r = await runInSandbox(ws, ["node", "-e", "for(;;){}"], { timeoutMs: 5_000 });
    expect(r.timedOut).toBe(true);
    const left = execFileSync("docker", ["ps", "-q", "--filter", "name=tt-run-"], { encoding: "utf8" }).trim();
    expect(left).toBe("");
  });

  it("generated files go in and come out intact; escaping paths are refused", async () => {
    const ws = await workspaceWith(OLD_NODE, { "package.json": "{}" });
    await writeFiles(ws, { "test/gen/deep/a.test.js": "// ünïcödé ✓\n" });
    expect(await readFile(ws, "test/gen/deep/a.test.js")).toBe("// ünïcödé ✓\n");
    await expect(writeFiles(ws, { "../escape.js": "x" })).rejects.toThrow(/escapes/);
  });

  describe("mocha on old Node (as in BugsJS)", () => {
    let ws: Workspace;

    beforeAll(async () => {
      ws = await workspaceWith(OLD_NODE, {
        "package.json": JSON.stringify({ name: "fixture", version: "1.0.0", devDependencies: { mocha: "5.2.0" } }),
        "math.js": "exports.sign = function (n) {\n  if (n < 0) return -1;\n  return 1;\n};\nexports.unused = function () {\n  return 0;\n};\n",
      });
      const many = Array.from({ length: 1500 }, (_, i) => `  it('case ${i} ${"padding ".repeat(6)}', function () {});`).join("\n");
      await writeFiles(ws, {
        "test/sign.test.js": [
          "var assert = require('assert');",
          "var m = require('../math');",
          "describe('sign', function () {",
          "  it('is 1 for positives', function () { assert.strictEqual(m.sign(5), 1); });",
          "  it('deliberately fails', function () { assert.strictEqual(m.sign(5), 2); });",
          "});",
          "describe('bulk', function () {",
          many,
          "});",
        ].join("\n"),
      });
      const inst = await install(ws, { trust: "user", tools: ["nyc@15"] });
      expect(inst.ok, inst.logTail).toBe(true);
    });

    it("reads a report far larger than 64 KB completely", async () => {
      const run = await runMocha(ws, { mochaArgs: ["test/"] });
      expect(run.reportFound).toBe(true);
      expect(run.stats).toMatchObject({ tests: 1502, passes: 1501, failures: 1 });
      expect(run.cases).toHaveLength(1502);
      expect(run.cases.find((c) => c.outcome === "failed")).toMatchObject({ title: "deliberately fails" });
    });

    it("measures coverage under Node 8 and reports it under Node 22", async () => {
      const run = await runMocha(ws, { mochaArgs: ["test/"], coverage: { include: ["math.js"] } });
      expect(run.coverage).not.toBeNull();
      const file = run.coverage!.files["math.js"]!;
      expect(file.branches).toMatchObject({ covered: 1, total: 2, pct: 50 }); // only the positive branch runs
      expect(file.functions).toMatchObject({ covered: 1, total: 2 }); //          `unused` never runs
    });
  });
});

const SUBJECTS = path.resolve(import.meta.dirname, "../../eval/subjects");
const SLOW = process.env["TT_SLOW"] === "1" && existsSync(path.join(SUBJECTS, "express-bug1-test"));

describe.skipIf(!DOCKER || !SLOW)("BugsJS Express bug 1 end to end (TT_SLOW=1)", () => {
  const mochaArgs = ["--require", "test/support/env", "test/", "test/acceptance/"]; // from Express_commands.csv

  async function runVersion(folder: string) {
    const ws = await createWorkspace({ image: OLD_NODE, sourceDir: path.join(SUBJECTS, folder) });
    workspaces.push(ws);
    const inst = await install(ws, { trust: "benchmark", tools: ["nyc@15"] });
    expect(inst.ok, inst.logTail).toBe(true);
    return runMocha(ws, { mochaArgs, coverage: {} });
  }

  it("exactly one test fails on buggy and passes on fixed", async () => {
    const [buggy, fixed] = await Promise.all([runVersion("express-bug1-test"), runVersion("express-bug1-full")]);
    const failed = (r: typeof buggy) => new Set(r.cases.filter((c) => c.outcome === "failed").map((c) => c.fullTitle));
    const fb = failed(buggy);
    const ff = failed(fixed);
    expect([...fb].filter((t) => !ff.has(t))).toEqual(["OPTIONS should only include each method once"]);
    expect([...ff].filter((t) => !fb.has(t))).toEqual([]);
    expect(fixed.coverage?.total.lines.pct).toBeGreaterThan(98);
  });
});
