/**
 * Real Docker checks of the sandbox guarantees. Skipped when Docker is not running.
 * The Express bug test is slow (~1–2 min) and only runs with TT_SLOW=1.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ochiai, rankOfFirst } from "@testingtool/core";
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
        // line 1-4: sign, line 5: abs, line 6-8: unused
        "math.js": "exports.sign = function (n) {\n  if (n < 0) return -1;\n  return 1;\n};\nexports.abs = function (n) { return n < 0 ? -n : n; };\nexports.unused = function () {\n  return 0;\n};\n",
      });
      const many = Array.from({ length: 1500 }, (_, i) => `  it('case ${i} ${"padding ".repeat(6)}', function () {});`).join("\n");
      await writeFiles(ws, {
        "test/sign.test.js": [
          "var assert = require('assert');",
          "var m = require('../math');",
          "describe('sign', function () {",
          "  it('is 1 for positives', function () { assert.strictEqual(m.sign(5), 1); });",
          "  it('deliberately fails', function () { assert.strictEqual(m.sign(5), 2); });",
          "  it('abs of 4 is 4', function () { assert.strictEqual(m.abs(4), 4); });",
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
      expect(run.stats).toMatchObject({ tests: 1503, passes: 1502, failures: 1 });
      expect(run.cases).toHaveLength(1503);
      expect(run.cases.find((c) => c.outcome === "failed")).toMatchObject({ title: "deliberately fails" });
    });

    it("measures coverage under Node 8 and reports it under Node 22", async () => {
      const run = await runMocha(ws, { mochaArgs: ["test/"], coverage: { include: ["math.js"] } });
      expect(run.coverage).not.toBeNull();
      const file = run.coverage!.files["math.js"]!;
      expect(file.branches).toMatchObject({ covered: 2, total: 4, pct: 50 }); // only the non-negative side of each check runs
      expect(file.functions).toMatchObject({ covered: 2, total: 3 }); //          `unused` never runs
    });

    it("records which lines each test ran, line status, and assertion details", async () => {
      const run = await runMocha(ws, { mochaArgs: ["test/"], coverage: { include: ["math.js"] } });
      const lines = (title: string) => run.cases.find((c) => c.title === title)?.linesByFile?.["math.js"];
      expect(lines("is 1 for positives")).toEqual([2, 3]); // sign's body only
      expect(lines("abs of 4 is 4")).toEqual([5]); //           abs only: different tests, different lines
      expect(run.coverage!.lineStatus["math.js"]).toEqual({
        covered: [1, 3, 6],
        partial: [2, 5], // ran, but the n < 0 side never did
        missed: [7],
      });
      const failed = run.cases.find((c) => c.title === "deliberately fails")!;
      expect(failed.assertion).toEqual({ expected: "2", actual: "1" });
      expect(failed.stack).toContain("sign.test.js");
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

    // Fault localization: which lines of lib/router/index.js does Ochiai blame,
    // and where do the lines the developers actually changed land?
    const target = "lib/router/index.js";
    const revealing = new Set([...fb].filter((t) => !ff.has(t))); // fail on buggy, pass on fixed
    const spectra = buggy.cases
      .filter((c) => c.outcome === "passed" || revealing.has(c.fullTitle))
      .map((c) => ({ failed: revealing.has(c.fullTitle), coveredLines: c.linesByFile?.[target] ?? [] }));
    const ranking = ochiai(spectra, 20);
    const faulty = changedLines(path.join(SUBJECTS, "express"), "Bug-1-test", "Bug-1-full", target);
    const rank = rankOfFirst(ranking, faulty);
    console.log(`[localization] Express bug 1: fixed lines ${faulty.join(",")}; top 5 ${JSON.stringify(ranking.slice(0, 5))}; rank of first fixed line: ${rank}`);
    expect(ranking.length).toBeGreaterThan(0);
    expect(faulty.length).toBeGreaterThan(0);
  });
});

/** Lines of `file` (in the `from` version) that the fix touched, from `git diff -U0`. Pure insertions count the lines around them. */
function changedLines(repo: string, from: string, to: string, file: string): number[] {
  const diff = execFileSync("git", ["-C", repo, "diff", "-U0", from, to, "--", file], { encoding: "utf8" });
  const lines = new Set<number>();
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) {
      lines.add(start); // inserted after this line
      lines.add(start + 1);
    } else {
      for (let l = start; l < start + count; l++) lines.add(l);
    }
  }
  return [...lines].sort((a, b) => a - b);
}
