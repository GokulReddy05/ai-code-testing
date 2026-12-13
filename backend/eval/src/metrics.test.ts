import { describe, expect, it } from "vitest";
import { bootstrapCI, brier, buildReport, isCompleted, sessionTotals, confusion, f1, mcc, mcnemar, precision, recall, rng, rq1, verdictRows, type BugResult, type VerdictRow } from "./index.ts";

const row = (verdict: VerdictRow["verdict"], truthCodeBug: boolean, confidence = 0.8, agreement: VerdictRow["agreement"] = 3): VerdictRow => ({ bug: 1, testId: "t", verdict, truthCodeBug, confidence, agreement });

describe("classification metrics (hand-checked)", () => {
  // 3 TP, 1 FP, 2 FN, 4 TN
  const rows = [
    ...Array.from({ length: 3 }, () => row("code-bug", true)),
    row("code-bug", false),
    row("test-bug", true),
    row("unsure", true), // unsure counts as not flagged
    ...Array.from({ length: 4 }, () => row("test-bug", false)),
  ];
  const c = confusion(rows);

  it("counts unsure as not flagged", () => expect(c).toEqual({ tp: 3, fp: 1, fn: 2, tn: 4 }));
  it("precision, recall, F1", () => {
    expect(precision(c)).toBeCloseTo(0.75);
    expect(recall(c)).toBeCloseTo(0.6);
    expect(f1(c)).toBeCloseTo(6 / 9);
  });
  it("MCC = (TP·TN − FP·FN) / sqrt(...)", () => {
    expect(mcc(c)).toBeCloseTo((3 * 4 - 1 * 2) / Math.sqrt(4 * 5 * 5 * 6));
    expect(mcc({ tp: 0, fp: 0, fn: 3, tn: 5 })).toBe(0); // an empty margin is 0, not NaN
  });
  it("Brier score treats confidence as P(code bug)", () => {
    expect(brier([row("code-bug", true, 0.9)])).toBeCloseTo(0.01);
    expect(brier([row("test-bug", true, 0.9)])).toBeCloseTo(0.81);
    expect(brier([row("unsure", false)])).toBeCloseTo(0.25);
  });
});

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

const result = (bug: number, config: "full" | "no-oracle", extra: Partial<BugResult>): BugResult => ({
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

describe("RQ1 rows and the report", () => {
  const full = [
    result(1, "full", {
      tests: [
        { testId: "t1", name: "a", state: "reported", verdict: "code-bug", votes: [{ verdict: "code-bug", confidence: 0.9 }, { verdict: "code-bug", confidence: 0.9 }, { verdict: "code-bug", confidence: 0.9 }], confidence: 0.9, repairs: 0, dropReason: null },
        { testId: "t2", name: "b", state: "active", verdict: "test-bug", votes: [{ verdict: "test-bug", confidence: 0.7 }, { verdict: "test-bug", confidence: 0.7 }, { verdict: "code-bug", confidence: 0.6 }], confidence: 0.7, repairs: 1, dropReason: null },
        { testId: "t3", name: "c", state: "reported", verdict: "code-bug", votes: null, confidence: 0.8, repairs: 0, dropReason: null },
        { testId: "t4", name: "d", state: "active", verdict: null, votes: null, confidence: null, repairs: 0, dropReason: null },
      ],
      labelled: [
        { testId: "t1", name: "a", role: "original", body: "", buggy: [], fixed: [], truth: "code-bug" },
        { testId: "t2", name: "b", role: "original", body: "", buggy: [], fixed: [], truth: "test-bug" },
        { testId: "t3", name: "c", role: "original", body: "", buggy: [], fixed: [], truth: "flaky" },
      ],
      summary: { revealed: true, detected: true, falseAlarms: 0, hidden: 0 },
    }),
  ];

  it("uses the judged (original) version's truth, and leaves flaky and unjudged tests out", () => {
    const rows = verdictRows(full);
    expect(rows.map((r) => [r.testId, r.verdict, r.truthCodeBug, r.agreement])).toEqual([
      ["t1", "code-bug", true, 3],
      ["t2", "test-bug", false, 2],
    ]);
    const r = rq1(rows);
    expect(r.mcc).toBe(1);
    expect(r.agreement).toMatchObject({ unanimous: 1, split: 1 });
  });

  it("builds Markdown, CSV and LaTeX with the headline numbers", () => {
    const out = buildReport("express", { full, "no-oracle": [result(1, "no-oracle", { summary: { revealed: true, detected: false, falseAlarms: 0, hidden: 1 } })] });
    expect(out.md).toContain("| **MCC** | **1.00**");
    expect(out.md).toMatch(/\| full \| 1 \| 1 \| \*\*1\*\* \|/);
    expect(out.md).toContain("McNemar (bugs detected, full vs. no-oracle, 1 paired bugs)");
    expect(out.bugsCsv.split("\n")[0]).toContain("project,bug,config");
    expect(out.tex).toContain("\\begin{tabular}");
  });
});

describe("report hygiene", () => {
  it("adds up live calls across sessions (a counter drop marks a resume)", () => {
    const b = (calls: number) => ({ type: "budget", calls, inputTokens: calls * 10, outputTokens: calls });
    // session 1 reached 37 calls, crashed; session 2 resumed and used 5 more
    expect(sessionTotals([b(10), { type: "coverage" }, b(37), b(2), b(5)])).toEqual({ calls: 42, inputTokens: 420, outputTokens: 42 });
    expect(sessionTotals([{ type: "run.started" }])).toBeNull();
  });

  it("leaves crashed runs out of the scores and lists them separately", () => {
    const ok = result(1, "full", {});
    const crashed = result(2, "full", { stop: { reason: "error", message: "fetch failed" } });
    expect([ok, crashed].map(isCompleted)).toEqual([true, false]);
    const md = buildReport("express", { full: [ok, crashed] }).md;
    expect(md).toContain("Not scored (the run crashed and will be re-run):** bug 2 (full): fetch failed");
    expect(md).toMatch(/\| full \| 1 \|/); // one scored bug
  });
});
