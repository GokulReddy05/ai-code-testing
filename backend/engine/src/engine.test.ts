import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Coverage, RunEvent } from "@testingtool/core";
import { QuotaError, type GeneratedTestDraft, type RepairTestInput, type Usage, type WriteTestsInput } from "@testingtool/generator";
import type { TestCaseResult } from "@testingtool/sandbox";
import { afterEach, describe, expect, it } from "vitest";
import { decideStop, looksLikeEsm, RunStore, runEngine, toCommonJs, UnsupportedModuleError, type RoundRun, type TestSession, type TestWriter } from "./index.ts";

const SOURCE = `/** Add two numbers. */
function add(a, b) {
  return a + b;
}
module.exports = { add };
`;

/** Scripted test writer: one batch of drafts per call (or an error), and one repaired body per repair call. */
class FakeWriter implements TestWriter {
  readonly model = "fake-model";
  readonly usage: Usage = { calls: 0, cachedCalls: 0, inputTokens: 0, outputTokens: 0 };
  readonly inputs: WriteTestsInput[] = [];
  readonly repairInputs: RepairTestInput[] = [];
  constructor(
    private readonly batches: Array<GeneratedTestDraft[] | Error>,
    private readonly repairs: string[] = [],
  ) {}
  async repairTest(input: RepairTestInput) {
    this.repairInputs.push(input);
    this.usage.calls++;
    return { body: this.repairs.shift() ?? input.body, note: "fake repair" };
  }
  async writeTests(input: WriteTestsInput) {
    this.inputs.push(input);
    const next = this.batches.shift() ?? [];
    if (next instanceof Error) throw next;
    this.usage.calls++;
    this.usage.inputTokens += 100;
    return next;
  }
  dailyCallsRemaining() {
    return 400 - this.usage.calls;
  }
  manifest() {
    return { model: this.model };
  }
}

/**
 * Scripted sandbox: each run reports the next coverage. A test fails if its name contains "fails",
 * unless its body contains the marker FIXED (what a successful fake repair writes).
 */
class FakeSession implements TestSession {
  readonly files: string[] = [];
  prepared = 0;
  disposed = 0;
  constructor(
    private readonly coverages: Coverage[],
    private readonly opts: { reportFound?: boolean[]; failPrepare?: boolean; lines?: number[]; crash?: boolean; notLoaded?: boolean } = {},
  ) {}
  async prepare() {
    if (this.opts.failPrepare) throw new Error("npm install failed");
    this.prepared++;
  }
  async run(file: { path: string; content: string }): Promise<RoundRun> {
    this.files.push(file.content);
    const i = this.files.length - 1;
    const blocks = file.content.split(/\n  it\(/).slice(1);
    const cases: TestCaseResult[] = blocks.map((b) => {
      const n = JSON.parse(/^("(?:[^"\\]|\\.)*")/.exec(b)![1]!) as string;
      const fails = n.includes("fails") && !b.includes("FIXED");
      return {
        fullTitle: `x ${n}`,
        title: n,
        outcome: fails ? "failed" : "passed",
        durationMs: 1,
        linesByFile: { "add.js": this.opts.lines ?? [3] },
        ...(fails && this.opts.crash
          ? { message: "helper is not defined", stack: "ReferenceError: helper is not defined\n    at context.<anonymous> (/work/tt-tests/generated.test.js:3:5)" }
          : fails
            ? { message: "expected 1 to equal 2", assertion: { expected: "2", actual: "1" } }
            : {}),
      };
    });
    const coverage = this.coverages[Math.min(i, this.coverages.length - 1)]!;
    return {
      reportFound: this.opts.notLoaded ? false : (this.opts.reportFound?.[i] ?? true),
      cases: this.opts.notLoaded ? [] : cases,
      coverage,
      lineStatus: { covered: [2, 3], partial: [], missed: coverage.line >= 100 ? [] : [5] },
      stderrTail: this.opts.notLoaded ? "\n Exception during run: PrismaClientInitializationError: did not initialize yet. Please run \"prisma generate\"\n    at new PrismaClient (/work/node_modules/.prisma/client/default.js:43:11)" : "",
    };
  }
  async dispose() {
    this.disposed++;
  }
}

const draft = (name: string, body = "assert.strictEqual(mod.add(1, 1), 2);", checks = ["add#behaviour"]): GeneratedTestDraft => ({ name, body, targets: ["add"], checks });

const dirs: string[] = [];
function runsDir() {
  const d = mkdtempSync(path.join(tmpdir(), "tt-runs-"));
  dirs.push(d);
  return d;
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function engineOpts(
  writer: TestWriter,
  session: TestSession,
  extra: { maxRounds?: number; store?: RunStore; events?: RunEvent[]; intent?: boolean } = {},
) {
  return {
    runId: "r1",
    input: { kind: "paste" as const, fileName: "add.js" },
    source: SOURCE,
    targetFile: "add.js",
    settings: {
      coverageTarget: 90,
      maxRounds: extra.maxRounds ?? 6,
      testKinds: ["unit" as const],
      ...(extra.intent === false ? { intentCoverage: false } : {}),
    },
    writer,
    session,
    ...(extra.store ? { store: extra.store } : {}),
    onEvent: (e: RunEvent) => extra.events?.push(e),
  };
}

describe("the loop", () => {
  it("runs the six steps per round, in order, and stops when coverage reaches the target", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("adds two numbers")], [draft("adds negatives")]]);
    const session = new FakeSession([{ line: 60, branch: 50 }, { line: 100, branch: 100 }]);
    const final = await runEngine(engineOpts(writer, session, { events }));

    expect(final.stop).toEqual({ reason: "coverage-target" });
    expect(final.history).toEqual([{ line: 60, branch: 50 }, { line: 100, branch: 100 }]);
    const steps = events.filter((e) => e.type === "step.started").map((e) => (e.type === "step.started" ? `${e.round}:${e.step}` : ""));
    expect(steps.slice(0, 6)).toEqual(["1:analyze", "1:generate", "1:execute", "1:repair", "1:measure", "1:decide"]);
    expect(events[0]!.type).toBe("run.started");
    expect(events.at(-1)).toMatchObject({ type: "run.stopped", reason: "coverage-target", rounds: 2 });
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(session.prepared).toBe(1);
    expect(session.disposed).toBe(1);
  });

  it("aims later rounds at the uncovered lines and tells the writer which tests exist", async () => {
    const writer = new FakeWriter([[draft("adds two numbers")], [draft("adds negatives")]]);
    await runEngine(engineOpts(writer, new FakeSession([{ line: 60, branch: 50 }, { line: 100, branch: 100 }])));
    expect(writer.inputs[0]).toMatchObject({ uncoveredLines: [], existingTestNames: [] });
    expect(writer.inputs[1]).toMatchObject({ uncoveredLines: [5], existingTestNames: ["adds two numbers"] });
    expect(writer.inputs[0]!.units.map((u) => u.name)).toEqual(["add"]);
  });

  it("reports each test's outcome, assertion and covered lines", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("adds two numbers"), draft("fails on purpose")]]);
    await runEngine(engineOpts(writer, new FakeSession([{ line: 100, branch: 100 }]), { events }));
    const executed = events.find((e) => e.type === "tests.executed");
    expect(executed?.type === "tests.executed" && executed.results).toEqual([
      { testId: "t1", outcome: "passed", durationMs: 1, coveredLines: [3] },
      { testId: "t2", outcome: "failed", durationMs: 1, message: "expected 1 to equal 2", assertion: { expected: "2", actual: "1" }, coveredLines: [3] },
    ]);
  });

  it("stops on a plateau: less than 1 point gained for 2 rounds in a row", async () => {
    const writer = new FakeWriter([[draft("a")], [draft("b")], [draft("c")], [draft("d")]]);
    const session = new FakeSession([{ line: 50, branch: 40 }, { line: 50.5, branch: 40 }, { line: 50.9, branch: 40.2 }]);
    const final = await runEngine(engineOpts(writer, session));
    expect(final.stop?.reason).toBe("plateau");
    expect(final.history).toHaveLength(3);
  });

  it("stops at the round limit", async () => {
    const writer = new FakeWriter([[draft("a")], [draft("b")]]);
    const final = await runEngine(engineOpts(writer, new FakeSession([{ line: 40, branch: 30 }, { line: 60, branch: 50 }]), { maxRounds: 2 }));
    expect(final.stop?.reason).toBe("round-limit");
  });

  it("never puts a test that does not even parse into the file", async () => {
    const session = new FakeSession([{ line: 100, branch: 100 }]);
    const final = await runEngine(engineOpts(new FakeWriter([[draft("good"), draft("broken", "assert.strictEqual(mod.add(1, 1), 2")]]), session));
    expect(final.tests.map((t) => t.name)).toEqual(["good"]);
    expect(session.files[0]).not.toContain("broken");
  });

  it("drops a round's new tests when the test file would not load, keeping the earlier ones", async () => {
    const writer = new FakeWriter([[draft("first")], [draft("second")], [draft("third")]]);
    const session = new FakeSession([{ line: 40, branch: 30 }, { line: 40, branch: 30 }, { line: 100, branch: 100 }], { reportFound: [true, false, true] });
    const final = await runEngine(engineOpts(writer, session));
    expect(final.tests.map((t) => [t.name, t.state])).toEqual([
      ["first", "active"],
      ["second", "dropped"],
      ["third", "active"],
    ]);
    expect(session.files[2]).not.toContain("second");
  });

  it("fails cleanly if the sandbox cannot be prepared", async () => {
    const events: RunEvent[] = [];
    const final = await runEngine(engineOpts(new FakeWriter([]), new FakeSession([], { failPrepare: true }), { events }));
    expect(final.stop?.reason).toBe("error");
    expect(events.map((e) => e.type)).toEqual(["run.started", "run.failed", "run.stopped"]);
  });
});

describe("checkpoints and resuming after the quota runs out", () => {
  it("stops with 'quota', saves where it was, and resumes from that exact step", async () => {
    const root = runsDir();
    const store = new RunStore(root, "r1");
    const first = await runEngine(
      engineOpts(new FakeWriter([[draft("a")], new QuotaError("daily cap")]), new FakeSession([{ line: 50, branch: 40 }]), { store }),
    );
    expect(first.stop?.reason).toBe("quota");
    expect(first.next).toEqual({ round: 2, step: "generate" });
    expect(RunStore.exists(root, "r1")).toBe(true);

    // The next day: load the checkpoint and continue.
    const saved = store.loadState();
    const resumed = await runEngine(
      engineOpts(new FakeWriter([[draft("b")]]), new FakeSession([{ line: 100, branch: 100 }]), { store }),
      saved,
    );
    expect(resumed.stop?.reason).toBe("coverage-target");
    expect(resumed.tests.map((t) => t.name)).toEqual(["a", "b"]);

    const events = store.readEvents();
    expect(events.filter((e) => e.type === "run.started")).toHaveLength(1); // no second start
    expect(events.filter((e) => e.type === "run.stopped").map((e) => (e.type === "run.stopped" ? e.reason : ""))).toEqual(["quota", "coverage-target"]);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1)); // sequence continues across the resume

    const manifest = JSON.parse(readFileSync(path.join(store.dir, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({ engine: "@testingtool/engine@0.1.0", targetFile: "add.js", generator: { model: "fake-model" } });
  });
});

describe("stop rules", () => {
  const rules = { coverageTarget: 90, maxRounds: 6, plateauRounds: 2, minGain: 1 };
  it("needs BOTH line and branch coverage at the target", () => {
    expect(decideStop([{ line: 95, branch: 80 }], rules)).toBeNull();
    expect(decideStop([{ line: 95, branch: 90 }], rules)).toBe("coverage-target");
  });
  it("a gain in either measure keeps the loop going", () => {
    expect(decideStop([{ line: 50, branch: 40 }, { line: 50, branch: 42 }, { line: 50.2, branch: 42 }], rules)).toBeNull();
  });
  it("nothing to decide before the first round", () => expect(decideStop([], rules)).toBeNull());
});

describe("pasted ES-module code", () => {
  const esm = `/** Add. */\nexport function add(a, b) {\n  return a + b;\n}\nexport const PI = 3.14;\nconst sq = (x) => x * x;\nexport { sq as square };\nexport default function main() {\n  return 1;\n}\n`;

  it("becomes CommonJS without moving a single line", () => {
    const cjs = toCommonJs(esm);
    expect(cjs.split("\n")).toHaveLength(esm.split("\n").length);
    expect(cjs.split("\n")[2]).toBe("  return a + b;");
    const mod = { exports: {} as Record<string, unknown> };
    new Function("module", "exports", cjs)(mod, mod.exports);
    expect(Object.keys(mod.exports).sort()).toEqual(["PI", "add", "default", "square"]);
    expect((mod.exports["square"] as (x: number) => number)(3)).toBe(9);
  });

  it("leaves CommonJS alone and refuses files that import other project files", () => {
    expect(looksLikeEsm(SOURCE)).toBe(false);
    expect(toCommonJs(SOURCE)).toBe(SOURCE);
    expect(() => toCommonJs('import { db } from "./db.js";\nexport const a = 1;')).toThrow(UnsupportedModuleError);
  });
});

describe("intent coverage: every documented promise needs a test", () => {
  it("keeps going past 100% code coverage until the open promise is checked", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("adds", undefined, [])], [draft("adds two numbers as documented")]]);
    const final = await runEngine(engineOpts(writer, new FakeSession([{ line: 100, branch: 100 }]), { events }));
    expect(final.history).toHaveLength(2); // round 1 had full code coverage but checked no promise
    expect(final.stop?.reason).toBe("coverage-target");
    expect(writer.inputs[0]!.openClauses?.map((c) => c.id)).toEqual(["add#behaviour"]);
    expect(writer.inputs[1]!.openClauses?.map((c) => c.id)).toEqual(["add#behaviour"]);
    const intents = events.filter((e) => e.type === "coverage").map((e) => (e.type === "coverage" ? e.intent : null));
    expect(intents).toEqual([
      { covered: 0, total: 1, pct: 0, open: ["add#behaviour"] },
      { covered: 1, total: 1, pct: 100, open: [] },
    ]);
  });

  it("does not believe a claim from a test that never ran the promised function", async () => {
    const writer = new FakeWriter([[draft("claims but calls nothing")], [draft("also claims")]]);
    const final = await runEngine(engineOpts(writer, new FakeSession([{ line: 100, branch: 100 }], { lines: [99] }), { maxRounds: 2 }));
    expect(final.openClauses).toEqual(["add#behaviour"]);
    expect(final.stop?.reason).toBe("round-limit");
  });

  it("ignores promise ids the model made up", async () => {
    const writer = new FakeWriter([[draft("adds", undefined, ["add#behaviour", "nonsense#throws-9"])]]);
    const final = await runEngine(engineOpts(writer, new FakeSession([{ line: 100, branch: 100 }])));
    expect(final.tests[0]!.checks).toEqual(["add#behaviour"]);
  });

  it("the code-coverage-only ablation stops at 100% code coverage but still records intent coverage", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("adds", undefined, [])]]);
    const final = await runEngine(engineOpts(writer, new FakeSession([{ line: 100, branch: 100 }]), { events, intent: false }));
    expect(final.history).toHaveLength(1);
    expect(final.stop?.reason).toBe("coverage-target");
    expect(writer.inputs[0]!.openClauses).toBeUndefined(); // the writer is not told about promises
    expect(events.find((e) => e.type === "coverage")).toMatchObject({ intent: { covered: 0, total: 1 } });
  });

  it("an intent gain counts as progress for the plateau rule", () => {
    const rules = { coverageTarget: 90, maxRounds: 6, plateauRounds: 2, minGain: 1, requireIntent: true };
    const flatCode = [
      { line: 100, branch: 100, intent: 40 },
      { line: 100, branch: 100, intent: 60 },
      { line: 100, branch: 100, intent: 80 },
    ];
    expect(decideStop(flatCode, rules)).toBeNull();
    expect(decideStop(flatCode, { ...rules, requireIntent: false })).toBe("coverage-target");
  });
});

describe("the repair step: repair failing tests, report the ones that stay failing", () => {
  const full = { line: 100, branch: 100 };
  const ofType = <T extends RunEvent["type"]>(events: RunEvent[], type: T) => events.filter((e): e is Extract<RunEvent, { type: T }> => e.type === type);

  it("a failing test is repaired and re-run in the same round", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("fails at first")]], ["/* FIXED */ assert.strictEqual(mod.add(1, 1), 2);"]);
    const session = new FakeSession([full]);
    const final = await runEngine(engineOpts(writer, session, { events }));

    expect(final.tests[0]).toMatchObject({ state: "active", repairs: 1, lastOutcome: "passed" });
    expect(session.files).toHaveLength(2); // the round's run + the re-run after the repair
    expect(writer.repairInputs[0]).toMatchObject({
      testName: "fails at first",
      intentSummary: expect.stringContaining("Add two numbers."),
      failure: { message: "expected 1 to equal 2", expected: "2", actual: "1" },
    });
    // The repair event keeps the original test, so the evaluation can tell whether a real bug was hidden.
    expect(ofType(events, "repair")).toEqual([
      expect.objectContaining({ round: 1, testId: "t1", attempt: 1, outcome: "fixed", before: "assert.strictEqual(mod.add(1, 1), 2);" }),
    ]);
    expect(ofType(events, "tests.executed")).toHaveLength(2);
  });

  it("a test still failing after 2 repairs is a POSSIBLE BUG: kept, run every round, never repaired again", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("fails: rejects bad input"), draft("adds")], [draft("adds more")]], ["assert.ok(1);", "assert.ok(2);"]);
    const half = { line: 60, branch: 50 };
    const session = new FakeSession([half, half, half, full]); // round 1: run + 2 re-runs; round 2: full
    const final = await runEngine(engineOpts(writer, session, { events }));

    expect(final.tests.map((t) => [t.name, t.state])).toEqual([
      ["fails: rejects bad input", "possible-bug"],
      ["adds", "active"],
      ["adds more", "active"],
    ]);
    expect(final.tests[0]!.repairs).toBe(2);
    expect(writer.repairInputs).toHaveLength(2); // not repaired again in round 2
    expect(session.files.at(-1)).toContain("fails: rejects bad input"); // still in the suite
    expect(ofType(events, "repair").map((e) => [e.attempt, e.outcome])).toEqual([
      [1, "still-failing"],
      [2, "possible-bug"],
    ]);
  });

  it("a repair that changes the INPUT is rejected, so the bug is reported instead of hidden", async () => {
    const events: RunEvent[] = [];
    const cheat = "/* FIXED */ assert.strictEqual(mod.add(2, 1), 3);";
    const writer = new FakeWriter([[draft("fails at first")]], [cheat, cheat]);
    const final = await runEngine(engineOpts(writer, new FakeSession([full]), { events }));
    expect(final.tests[0]).toMatchObject({ state: "possible-bug", body: "assert.strictEqual(mod.add(1, 1), 2);" });
    expect(writer.repairInputs.map((i) => i.lostInputs)).toEqual([undefined, ["add argument 1 = 1"]]); // the 2nd try is told why
    expect(ofType(events, "repair").map((e) => [e.outcome, e.rejectedFor])).toEqual([
      ["still-failing", ["add argument 1 = 1"]],
      ["possible-bug", ["add argument 1 = 1"]],
    ]);
  });

  it("a test that still CRASHES BY ITSELF after 2 repairs is removed as broken, not reported", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("fails: calls a missing helper")]], ["assert.ok(1);", "assert.ok(2);"]);
    const final = await runEngine(engineOpts(writer, new FakeSession([full], { crash: true }), { events }));
    expect(final.tests[0]).toMatchObject({ state: "dropped", dropReason: "broken-test", repairs: 2 });
    expect(ofType(events, "repair").map((e) => e.outcome)).toEqual(["still-failing", "broken-test"]);
  });

  it("stops with the reason when the tests cannot load the code 2 rounds in a row", async () => {
    const events: RunEvent[] = [];
    const writer = new FakeWriter([[draft("a")], [draft("b")], [draft("c")]]);
    const final = await runEngine(engineOpts(writer, new FakeSession([{ line: 0, branch: 0 }], { notLoaded: true }), { events }));
    const failed = ofType(events, "run.failed")[0]!;
    expect(failed.message).toContain("could not load your code, 2 rounds in a row");
    expect(failed.message).toContain("Reason: PrismaClientInitializationError: did not initialize yet");
    expect(final.stop?.reason).toBe("error");
    expect(ofType(events, "tests.executed")).toHaveLength(2);
  });

  it("each new test carries the functions it targets", async () => {
    const events: RunEvent[] = [];
    await runEngine(engineOpts(new FakeWriter([[draft("adds")]]), new FakeSession([full]), { events }));
    expect(ofType(events, "tests.generated")[0]!.tests[0]!.targets).toEqual(["add"]);
  });

  it("records the repair limit in the manifest", async () => {
    const root = runsDir();
    const store = new RunStore(root, "r1");
    await runEngine(engineOpts(new FakeWriter([[draft("adds")]]), new FakeSession([full]), { store }));
    const manifest = JSON.parse(readFileSync(path.join(store.dir, "manifest.json"), "utf8"));
    expect(manifest.repair).toEqual({ maxRepairs: 2, keepsInputs: true });
  });

  it("a quota stop during repairs resumes at the repair step", async () => {
    const root = runsDir();
    const store = new RunStore(root, "r1");
    const first = await runEngine(
      engineOpts(new QuotaWriter([[draft("fails one")]]), new FakeSession([full]), { store }),
    );
    expect(first.stop?.reason).toBe("quota");
    expect(first.next).toEqual({ round: 1, step: "repair" });

    const writer = new FakeWriter([], ["/* FIXED */ assert.strictEqual(mod.add(1, 1), 2);"]);
    const resumed = await runEngine(engineOpts(writer, new FakeSession([full]), { store }), store.loadState());
    expect(resumed.tests[0]).toMatchObject({ state: "active", repairs: 1, lastOutcome: "passed" });
  });
});

/** A writer whose repair calls hit the daily quota. */
class QuotaWriter extends FakeWriter {
  override async repairTest(): Promise<{ body: string; note: string }> {
    throw new QuotaError("daily cap");
  }
}
