import { describe, expect, it } from "vitest";
import { bootstrapCI, buildReport, isCompleted, mcnemar, rng, sessionTotals, withRequests, estimatedInputTokens, type BugResult } from "./index.ts";

describe("statistics", () => {
  it("the seeded PRNG is reproducible", () => {
    const a = rng(7);
    const b = rng(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  it("bootstrap CI brackets the estimate and is identical on every rebuild", () => {
    const xs = Array.from({ length: 40 }, (_, i) => (i % 4 === 0 ? 1 : 0));
    const mean = (s: number[]) => s.reduce((t, x) => t + x, 0) / s.length;
    const [lo, hi] = bootstrapCI(xs, mean);
    expect(lo).toBeLessThanOrEqual(0.25);
    expect(hi).toBeGreaterThanOrEqual(0.25);
    expect(bootstrapCI(xs, mean)).toEqual([lo, hi]);
  });
  it("exact McNemar on the discordant pairs", () => {
    expect(mcnemar([true, true, true, false], [false, false, false, false])).toEqual({ onlyA: 3, onlyB: 0, p: 0.25 });
    expect(mcnemar([true, false], [true, false]).p).toBe(1);
  });
});

const result = (bug: number, config: "langgraph" | "testpilot", extra: Partial<BugResult>): BugResult => ({
  schema: 1,
  project: "express",
  bug,
  config,
  category: null,
  target: "lib/x.js",
  changedFiles: ["lib/x.js"],
  image: "node:8",
  runId: "r",
  model: "m",
  stop: { reason: "plateau" },
  rounds: 3,
  coverage: { line: 80, branch: 60 },
  intentCoverage: 50,
  usage: { calls: 10, cachedCalls: 0, inputTokens: 1, outputTokens: 1 },
  tests: [],
  labelled: [],
  summary: { revealed: false, detected: false, falseAlarms: 0, hidden: 0 },
  finishedAt: "",
  ...extra,
});

describe("the report", () => {
  it("builds Markdown, CSV and LaTeX with the headline numbers and the paired comparison", () => {
    const ours = [
      result(1, "langgraph", {
        coverage: { line: 90, branch: 80 },
        tests: [{ testId: "t1", name: "a", state: "possible-bug", repairs: 2, dropReason: null }],
        labelled: [{ testId: "t1", name: "a", role: "original", body: "", buggy: [], fixed: [], truth: "code-bug" }],
        summary: { revealed: true, detected: true, falseAlarms: 0, hidden: 0 },
      }),
    ];
    const tp = [result(1, "testpilot", { coverage: { line: 60, branch: 40 } })];
    const out = buildReport("express", { langgraph: ours, testpilot: tp });
    expect(out.md).toMatch(/\| langgraph \| 1 \| 90\.0%/);
    expect(out.md).toContain("| 1 | **1** | 0 | 0 of 1 |");
    expect(out.md).toContain("LangGraph vs TestPilot on 1 paired bugs:** line coverage 1 of 1 bugs higher with LangGraph; mean difference 30.0 points");
    expect(out.md).toContain("McNemar (bugs revealed, 1 paired bugs):** only LangGraph 1, only TestPilot 0");
    expect(out.bugsCsv.split("\n")[0]).toContain("project,bug,config");
    expect(out.tex).toContain("\\begin{tabular}");
  });
});

describe("report hygiene", () => {
  it("counts a cached answer as a request for both tools, and estimates tokens from the live ones", () => {
    const usage = { calls: 2, cachedCalls: 8, inputTokens: 1000, outputTokens: 1 };
    expect(withRequests(result(1, "testpilot", { usage })).usage.calls).toBe(10);
    const ours = withRequests(result(1, "langgraph", { usage }));
    expect(ours.usage.calls).toBe(10);
    expect(estimatedInputTokens([ours])).toBe(5000); // 500 per live request x 10
    // A resumed run: the last session saw 3 answers, the event log 12.
    const events = [...Array(4).fill({ type: "tests.generated" }), ...Array(8).fill({ type: "repair" })];
    expect(withRequests(result(1, "langgraph", { usage: { ...usage, calls: 3, cachedCalls: 0 } }), events).usage.calls).toBe(12);
  });

  it("adds up live calls across sessions (a counter drop marks a resume)", () => {
    const b = (calls: number) => ({ type: "budget", calls, inputTokens: calls * 10, outputTokens: calls });
    // session 1 reached 37 calls, crashed; session 2 resumed and used 5 more
    expect(sessionTotals([b(10), { type: "coverage" }, b(37), b(2), b(5)])).toEqual({ calls: 42, inputTokens: 420, outputTokens: 42 });
    expect(sessionTotals([{ type: "run.started" }])).toBeNull();
  });

  it("leaves crashed runs out of the scores and lists them separately", () => {
    const ok = result(1, "langgraph", {});
    const crashed = result(2, "langgraph", { stop: { reason: "error", message: "fetch failed" } });
    expect([ok, crashed].map(isCompleted)).toEqual([true, false]);
    const md = buildReport("express", { langgraph: [ok, crashed] }).md;
    expect(md).toContain("Not scored (the run crashed and will be re-run):** bug 2 (langgraph): fetch failed");
    expect(md).toMatch(/\| langgraph \| 1 \|/); // one scored bug
  });
});
