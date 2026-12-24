import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RunEvent } from "@testingtool/core";
import type { EngineState, RoundRun, TestSession } from "@testingtool/engine";
import { afterEach, describe, expect, it } from "vitest";
import { labelVersions, parseBugList, prepareSubject, readBugMeta, summarize, truthOf, versionsToLabel, type LabelledVersion, type TestRecord } from "./index.ts";

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), "tt-eval-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("ground truth from buggy vs. fixed", () => {
  it("fails on buggy and passes on fixed, every time, is a real code bug", () => {
    expect(truthOf(["failed", "failed", "failed"], ["passed", "passed", "passed"])).toBe("code-bug");
    expect(truthOf(["failed", "error", "failed"], ["passed", "passed", "passed"])).toBe("code-bug"); // an error is a failure
  });
  it("fails on both is a test bug; passing on buggy cannot reveal the bug; mixed results are flaky", () => {
    expect(truthOf(["failed", "failed", "failed"], ["failed", "failed", "failed"])).toBe("test-bug");
    expect(truthOf(["passed", "passed", "passed"], ["passed", "passed", "passed"])).toBe("passes-on-buggy");
    expect(truthOf(["failed", "passed", "failed"], ["passed", "passed", "passed"])).toBe("flaky");
    expect(truthOf(["failed", "failed", "failed"], ["passed", "failed", "passed"])).toBe("flaky");
    expect(truthOf([], [])).toBe("flaky");
  });
});

type T = EngineState["tests"][number];
const test = (id: string, extra: Partial<T>): T => ({ id, name: `name ${id}`, body: `body ${id}`, round: 1, targets: [], checks: [], state: "active", ...extra });
const repair = (testId: string, attempt: 1 | 2, before: string, after: string): RunEvent => ({
  type: "repair",
  runId: "r",
  seq: 1,
  at: "",
  round: 1,
  testId,
  attempt,
  outcome: attempt === 2 ? "possible-bug" : "still-failing",
  before,
  after,
});

describe("which test versions get labelled", () => {
  it("takes every test that ever failed, as first written and after each repair", () => {
    const state = {
      tests: [
        test("t1", { lastOutcome: "passed" }), // always passed: cannot reveal the bug
        test("t2", { state: "possible-bug", lastOutcome: "failed" }),
        test("t3", { repairs: 2, state: "possible-bug", body: "v3" }),
        test("t4", { state: "dropped", dropReason: "did-not-load", lastOutcome: "error" }),
      ],
    };
    const events = [repair("t3", 1, "v1", "v2"), repair("t3", 2, "v2", "v3")];
    expect(versionsToLabel(state, events).map((v) => [v.testId, v.role, v.body])).toEqual([
      ["t2", "original", "body t2"],
      ["t3", "original", "v1"],
      ["t3", "repair-1", "v2"],
      ["t3", "repair-2", "v3"],
    ]);
  });
});

/** Fake sandbox: each Mocha title passes or fails per version of the code, as scripted. */
class FakeSession implements TestSession {
  runs = 0;
  constructor(private readonly outcome: (title: string, run: number) => "passed" | "failed") {}
  async prepare() {}
  async run(file: { path: string; content: string }): Promise<RoundRun> {
    const titles = [...file.content.matchAll(/it\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string);
    const run = this.runs++;
    return {
      reportFound: true,
      cases: titles.map((t) => ({ fullTitle: t, title: t, outcome: this.outcome(t, run), durationMs: 1 })),
      coverage: null,
      lineStatus: null,
      stderrTail: "",
    };
  }
  async dispose() {}
}

describe("labelling in the sandbox", () => {
  it("runs every version 3 times on buggy and on fixed, and derives its truth", async () => {
    const buggy = new FakeSession((t, run) => (t === "t3/original" && run === 1 ? "passed" : "failed"));
    const fixed = new FakeSession((t) => (t === "t2/original" || t === "t3/original" ? "passed" : "failed"));
    const res = await labelVersions(
      [
        { testId: "t1", name: "a", role: "original", body: "x" },
        { testId: "t2", name: "b", role: "original", body: "y" },
        { testId: "t3", name: "c", role: "original", body: "z" },
      ],
      { targetFile: "lib/x.js", session: (w) => (w === "buggy" ? buggy : fixed) },
    );
    expect(buggy.runs).toBe(3);
    expect(fixed.runs).toBe(3);
    expect(res.versions.map((v) => [v.testId, v.truth])).toEqual([
      ["t1", "test-bug"],
      ["t2", "code-bug"],
      ["t3", "flaky"],
    ]);
  });

  it("a version with a syntax error is a wrong test and does not stop the others from being labelled", async () => {
    const files: string[] = [];
    const session = (): TestSession => ({
      prepare: async () => {},
      dispose: async () => {},
      run: async (file) => {
        files.push(file.content);
        return { reportFound: true, cases: [{ fullTitle: "x t2/original", title: "t2/original", outcome: "passed", durationMs: 1 }], coverage: null, lineStatus: null, stderrTail: "" };
      },
    });
    const bad = "assert.ok(etag.startsWith('W/\\\"\"));"; // TestPilot, Express bug 5: an unterminated string
    const res = await labelVersions([{ testId: "t1", name: "a", role: "original", body: bad }, { testId: "t2", name: "b", role: "original", body: "assert.ok(1);" }], { targetFile: "x.js", session });
    expect(files[0]).not.toContain("startsWith");
    expect(res.problem).toBeUndefined();
    expect(res.versions.map((v) => v.truth)).toEqual(["test-bug", "passes-on-buggy"]);
  });

  it("a test that takes the whole process down on one version counts only against itself (Express bug 11)", async () => {
    const session = (which: "buggy" | "fixed"): TestSession => ({
      prepare: async () => {},
      dispose: async () => {},
      run: async (file) => {
        const titles = [...file.content.matchAll(/it\("([^"]+)"/g)].map((m) => m[1]!);
        if (which === "fixed" && titles.includes("t1/original")) return { reportFound: false, cases: [], coverage: null, lineStatus: null, stderrTail: "AssertionError" };
        return { reportFound: true, cases: titles.map((t) => ({ fullTitle: t, title: t, outcome: which === "fixed" ? ("passed" as const) : ("failed" as const), durationMs: 1 })), coverage: null, lineStatus: null, stderrTail: "" };
      },
    });
    const res = await labelVersions([{ testId: "t1", name: "a", role: "original", body: "x" }, { testId: "t2", name: "b", role: "original", body: "y" }], { targetFile: "x.js", session });
    expect(res.problem).toBeUndefined();
    expect(res.versions.map((v) => [v.testId, v.truth])).toEqual([["t1", "test-bug"], ["t2", "code-bug"]]);
  });

  it("refuses to label when the file does not load", async () => {
    const broken: TestSession = { prepare: async () => {}, dispose: async () => {}, run: async () => ({ reportFound: false, cases: [], coverage: null, lineStatus: null, stderrTail: "SyntaxError" }) };
    const res = await labelVersions([{ testId: "t1", name: "a", role: "original", body: "x" }], { targetFile: "x.js", session: () => broken });
    expect(res.problem).toMatch(/did not load on the buggy version/);
    expect(res.versions).toEqual([]);
  });
});

const rec = (testId: string, extra: Partial<TestRecord>): TestRecord => ({ testId, name: testId, state: "active", repairs: 0, dropReason: null, ...extra });
const lab = (testId: string, role: LabelledVersion["role"], truth: LabelledVersion["truth"]): LabelledVersion => ({ testId, name: testId, role, body: "", buggy: [], fixed: [], truth });

describe("per-bug summary (the paper's raw numbers)", () => {
  it("a bug-revealing test reported as a possible bug is a detection; a wrong report is a false alarm", () => {
    const s = summarize(
      [rec("t1", { state: "possible-bug", repairs: 2 }), rec("t2", { state: "possible-bug", repairs: 2 }), rec("t3", { repairs: 1 })],
      [lab("t1", "original", "code-bug"), lab("t2", "original", "test-bug"), lab("t3", "original", "test-bug"), lab("t3", "repair-1", "passes-on-buggy")],
    );
    expect(s).toEqual({ revealed: true, detected: true, falseAlarms: 1, hidden: 0 });
  });

  it("revealed but not reported: the test was dropped (TestPilot discards failing tests)", () => {
    const s = summarize([rec("t1", { state: "dropped", dropReason: "discarded-failing" })], [lab("t1", "original", "code-bug")]);
    expect(s).toEqual({ revealed: true, detected: false, falseAlarms: 0, hidden: 0 });
  });

  it("a bug revealed only by the repaired version counts (TestPilot's retry, Express bug 3)", () => {
    const versions = [lab("t1", "original", "test-bug"), lab("t1", "repair-1", "code-bug")];
    expect(summarize([rec("t1", { state: "dropped", repairs: 1, dropReason: "discarded-failing" })], versions)).toEqual({ revealed: true, detected: false, falseAlarms: 0, hidden: 0 });
    expect(summarize([rec("t1", { state: "possible-bug", repairs: 1 })], versions)).toEqual({ revealed: true, detected: true, falseAlarms: 0, hidden: 0 });
  });

  it("a bug-revealing test repaired until it passes on the buggy code is a HIDDEN bug", () => {
    const s = summarize([rec("t1", { repairs: 1 })], [lab("t1", "original", "code-bug"), lab("t1", "repair-1", "passes-on-buggy")]);
    expect(s).toEqual({ revealed: true, detected: false, falseAlarms: 0, hidden: 1 });
  });

  it("a flaky report is not counted as a false alarm", () => {
    const s = summarize([rec("t1", { state: "possible-bug", repairs: 2 })], [lab("t1", "original", "flaky")]);
    expect(s.falseAlarms).toBe(0);
  });
});

describe("bug selection", () => {
  it("parses ranges and lists", () => {
    expect(parseBugList("1-3,7, 5")).toEqual([1, 2, 3, 5, 7]);
    expect(() => parseBugList("one")).toThrow();
  });
});

const DATASET = path.resolve(import.meta.dirname, "../../../../bug-dataset");
const EXPRESS = path.resolve(import.meta.dirname, "../subjects/express");

describe.skipIf(!existsSync(DATASET))("BugsJS metadata (local copy of the dataset)", () => {
  it("reads Express's 27 bugs, defaulting to Node 8", () => {
    const meta = readBugMeta(DATASET, "express");
    expect(meta.size).toBe(27);
    expect(meta.get(1)).toMatchObject({ id: 1, nodeImage: "node:8" });
    expect(meta.get(1)!.category).toMatch(/incorrect feature implementation/);
  });
});

describe.skipIf(!existsSync(path.join(EXPRESS, ".git")))("subject preparation (real Express clone, git only, nothing runs)", () => {
  it("exports buggy (Bug-N) and fixed (Bug-N-fix) without the project's tests", () => {
    const s = prepareSubject({ repo: EXPRESS, project: "express", bug: 1, subjectsDir: tempDir() });
    expect(s.changedFiles).toEqual(["lib/router/index.js"]);
    expect(existsSync(path.join(s.buggyDir, "lib/router/index.js"))).toBe(true);
    expect(existsSync(path.join(s.buggyDir, "test"))).toBe(false);
    expect(existsSync(path.join(s.fixedDir, "test"))).toBe(false);
    const buggy = readFileSync(path.join(s.buggyDir, s.changedFiles[0]!), "utf8");
    const fixed = readFileSync(path.join(s.fixedDir, s.changedFiles[0]!), "utf8");
    expect(buggy).not.toBe(fixed);
    expect(readFileSync(path.join(s.buggyDir, "lib/request.js"), "utf8")).toBe(readFileSync(path.join(s.fixedDir, "lib/request.js"), "utf8"));
  });
});

const SLOW = process.env["TT_SLOW"] === "1" && existsSync(path.join(EXPRESS, ".git"));

describe.skipIf(!SLOW)("labelling Express bug 1 in real Docker (TT_SLOW=1, no AI calls)", () => {
  it("a hand-written project-mode test (pkg + supertest) is labelled exactly as BugsJS says", async () => {
    const { DockerSession, projectContext } = await import("@testingtool/engine");
    const s = prepareSubject({ repo: EXPRESS, project: "express", bug: 1, subjectsDir: path.join(EXPRESS, "..") });
    const project = projectContext(s.buggyDir);
    expect(project).toMatchObject({ name: "express" });
    expect(project.tools).toContain("supertest");
    const optionsOf = `var app = pkg();
app.get('/users', function (req, res) { res.end(); });
app.put('/users', function (req, res) { res.end(); });
app.get('/users', function (req, res) { res.end(); });
var res = await require('supertest')(app).options('/users');`;
    const res = await labelVersions(
      [
        // The real bug: the buggy router lists GET twice.
        { testId: "reveals", name: "lists each method once", role: "original", body: `${optionsOf}\nassert.strictEqual(res.headers['allow'], 'GET,PUT');` },
        // A wrong test: it forgets PUT, so it fails on both versions.
        { testId: "wrong", name: "lists only GET", role: "original", body: `${optionsOf}\nassert.strictEqual(res.headers['allow'], 'GET');` },
        // Unrelated to the bug: passes on both.
        { testId: "fine", name: "answers OPTIONS with 200", role: "original", body: `${optionsOf}\nassert.strictEqual(res.status, 200);` },
      ],
      {
        targetFile: s.changedFiles[0]!,
        project,
        session: (which) => new DockerSession({ source: { kind: "dir", dir: which === "buggy" ? s.buggyDir : s.fixedDir }, targetFile: s.changedFiles[0]!, image: s.nodeImage, trust: "benchmark" }),
      },
    );
    expect(res.problem).toBeUndefined();
    expect(res.versions.map((v) => [v.testId, v.truth])).toEqual([
      ["reveals", "code-bug"],
      ["wrong", "test-bug"],
      ["fine", "passes-on-buggy"],
    ]);
  });
});
