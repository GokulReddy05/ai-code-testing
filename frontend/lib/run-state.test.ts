import { describe, expect, it } from "vitest";
import { SAMPLE_RUN } from "@/fixtures/sample-run";
import { bugReportMarkdown } from "./bug-report";
import { byFunction, countTests, EMPTY_RUN, possibleBugs, reduce, reduceAll, resultSentence } from "./run-state";

describe("run state from the recorded sample run", () => {
  const run = reduceAll(SAMPLE_RUN);

  it("ends stopped at the coverage target after 3 rounds", () => {
    expect(run.stopped).toMatchObject({ reason: "coverage-target", rounds: 3 });
    expect(run.rounds.map((r) => r.round)).toEqual([1, 2, 3]);
    expect(run.rounds.every((r) => r.steps.every((s) => s.status === "done"))).toBe(true);
  });

  it("tracks coverage per round", () => {
    expect(run.coverage.map((c) => [c.line, c.branch])).toEqual([[60, 50], [100, 75], [100, 100]]);
  });

  it("gives every test its final status", () => {
    const status = Object.fromEntries(run.tests.map((t) => [t.id, t.status]));
    expect(status).toMatchObject({ t1: "passed", t3: "possible-bug", t4: "repaired", t8: "repaired", t11: "passed" });
    expect(run.tests).toHaveLength(11);
  });

  it("lists the possible bugs: tests still failing after 2 repairs", () => {
    expect(possibleBugs(run).map((t) => t.id)).toEqual(["t3"]);
    expect(run.tests.find((t) => t.id === "t3")!.repairHistory.map((r) => r.outcome)).toEqual(["still-failing", "possible-bug"]);
  });

  it("answers 'does it work?' per condition and per function", () => {
    expect(countTests(run)).toEqual({ conditions: 11, works: 10, fails: 1, broken: 0, notRun: 0 });
    expect(resultSentence(run).text).toBe("Your code works in 10 of 11 conditions tested. 1 possible bug.");
    expect(byFunction(run.tests).map((g) => [g.name, g.works, g.decided])).toEqual([
      ["applyDiscount", 5, 6],
      ["cartTotal", 3, 3],
      ["formatPrice", 2, 2],
    ]);
  });

  it("a test whose file did not load 'could not run': not a condition, and the run never says 'works'", () => {
    const first = SAMPLE_RUN.slice(0, SAMPLE_RUN.findIndex((e) => e.type === "tests.executed"));
    const gen = first.find((e) => e.type === "tests.generated")!;
    const ids = gen.type === "tests.generated" ? gen.tests.map((t) => t.id) : [];
    const last = first.at(-1)!;
    const state = reduce(reduceAll(first), { type: "tests.executed", runId: last.runId, seq: last.seq + 1, at: last.at, round: 1, results: ids.map((testId) => ({ testId, outcome: "error" as const, durationMs: 0, message: "The test file did not load" })) });
    expect(state.tests.every((t) => t.status === "not-run")).toBe(true);
    expect(countTests(state)).toMatchObject({ conditions: 0, notRun: ids.length });
    const ended = reduce(state, { type: "run.stopped", runId: last.runId, seq: last.seq + 2, at: last.at, reason: "plateau", rounds: 1, finalCoverage: { line: 0, branch: 0 } });
    expect(resultSentence(ended).text).toBe("Nothing was tested: the tests could not load your code.");
  });

  it("leaves a broken test out of the conditions", () => {
    const last = SAMPLE_RUN.at(-1)!;
    const broken = reduce(run, { type: "repair", runId: last.runId, seq: run.lastSeq + 1, at: last.at, round: 3, testId: "t11", attempt: 2, outcome: "broken-test" });
    expect(broken.tests.find((t) => t.id === "t11")!.status).toBe("broken");
    expect(countTests(broken)).toMatchObject({ conditions: 10, broken: 1 });
    expect(byFunction(broken.tests).find((g) => g.name === "formatPrice")!.tests).toHaveLength(1);
  });

  it("ignores an event it has already applied (replayed stream)", () => {
    const once = reduce(EMPTY_RUN, SAMPLE_RUN[0]!);
    expect(reduce(once, SAMPLE_RUN[0]!)).toBe(once);
  });

  it("writes a Markdown bug report", () => {
    const md = bugReportMarkdown(run);
    expect(md).toContain("# Bug report: pricing.js");
    expect(md).toContain("rejects a negative discount");
    expect(md).toContain("**Actual:** returns 105");
  });

  it("keeps each failing test's assertion, stack and covered lines", () => {
    const t4 = run.tests.find((t) => t.id === "t4")!;
    expect(t4.assertion).toEqual({ expected: "33.34", actual: "33.33" });
    expect(t4.stack).toContain("pricing.test.js:15");
    expect(t4.coveredLines).toEqual([9, 10]);
  });

  it("records the repair history and shows the repaired code", () => {
    const t4 = run.tests.find((t) => t.id === "t4")!;
    expect(t4.repairHistory).toHaveLength(1);
    expect(t4.repairHistory[0]).toMatchObject({ before: expect.stringContaining("33.34"), after: expect.stringContaining("33.33") });
    expect(t4.code).toContain("toBe(33.33)");
  });

  it("tracks the latest line status for the editor gutter", () => {
    expect(run.lineStatus).toEqual({ covered: [9, 10, 18, 23, 24], partial: [], missed: [] });
    const afterRound1 = reduceAll(SAMPLE_RUN.filter((e) => !("round" in e) || e.round === 1));
    expect(afterRound1.lineStatus).toEqual({ covered: [9, 10, 18], partial: [], missed: [23, 24] });
  });

  it("keeps the fault-localization ranking as data (not shown in the UI)", () => {
    expect(run.localizations.at(-1)?.suspicious).toEqual([
      { line: 10, score: 0.577 },
      { line: 9, score: 0.5 },
    ]);
  });
});

describe("a possible bug in later rounds", () => {
  it("stays a possible bug when the engine re-runs it and it fails again (the test is kept as proof)", () => {
    const run = reduceAll(SAMPLE_RUN);
    const t3 = run.tests.find((t) => t.id === "t3")!;
    const last = SAMPLE_RUN.at(-1)!;
    const rerun = reduce(run, {
      type: "tests.executed",
      runId: last.runId,
      seq: run.lastSeq + 1,
      at: last.at,
      round: 4,
      results: [{ testId: t3.id, outcome: "failed", durationMs: 1, message: "still failing" }],
    });
    expect(rerun.tests.find((t) => t.id === "t3")!.status).toBe("possible-bug");
  });
});
