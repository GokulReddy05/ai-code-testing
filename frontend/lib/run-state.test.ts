import { describe, expect, it } from "vitest";
import { SAMPLE_RUN } from "@/fixtures/sample-run";
import { bugReportMarkdown } from "./bug-report";
import { codeBugs, EMPTY_RUN, judgedTests, reduce, reduceAll } from "./run-state";

describe("run state from the recorded sample run", () => {
  const run = reduceAll(SAMPLE_RUN);

  it("ends stopped at the coverage target after 3 rounds", () => {
    expect(run.stopped).toMatchObject({ reason: "coverage-target", rounds: 3 });
    expect(run.rounds.map((r) => r.round)).toEqual([1, 2, 3]);
    expect(run.rounds.every((r) => r.steps.every((s) => s.status === "done"))).toBe(true);
  });

  it("tracks coverage per round", () => {
    expect(run.coverage.map((c) => c.line)).toEqual([62, 85, 94]);
  });

  it("gives every test its final status", () => {
    const status = Object.fromEntries(run.tests.map((t) => [t.id, t.status]));
    expect(status).toMatchObject({ t1: "passed", t3: "code-bug", t4: "repaired", t8: "unsure", t10: "passed" });
    expect(run.tests).toHaveLength(10);
  });

  it("lists judged tests and code bugs", () => {
    expect(judgedTests(run).map((t) => t.id)).toEqual(["t3", "t4", "t8"]);
    expect(codeBugs(run).map((t) => t.id)).toEqual(["t3"]);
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
});
