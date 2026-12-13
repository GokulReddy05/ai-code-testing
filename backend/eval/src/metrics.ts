/**
 * The paper's numbers, computed from the per-bug result files (docs/RESEARCH.md §3a).
 * Pure functions only: every table can be rebuilt from backend/eval/results with one command.
 *
 * RQ1 unit = one judged test (the oracle's verdict on the test AS FIRST WRITTEN).
 *   Positive class = "code-bug". Predicted positive = verdict "code-bug";
 *   "unsure" counts as not flagged (§5). Truth "flaky" or missing → left out.
 */
import type { VerdictKind } from "@testingtool/core";
import type { BugResult } from "./run-bug.ts";

export interface VerdictRow {
  bug: number;
  testId: string;
  verdict: VerdictKind;
  /** Truth of the judged version: is it a real code bug? */
  truthCodeBug: boolean;
  confidence: number;
  /** 3 = all votes agreed, 2 = a 2-1 vote, 1 = a 1-1-1 split. */
  agreement: 1 | 2 | 3;
}

/** RQ1 rows from the full tool's results. */
export function verdictRows(results: readonly BugResult[]): VerdictRow[] {
  const rows: VerdictRow[] = [];
  for (const r of results) {
    for (const t of r.tests) {
      if (!t.verdict) continue;
      const original = r.labelled.find((v) => v.testId === t.testId && v.role === "original");
      if (!original || original.truth === "flaky") continue;
      const counts = new Map<string, number>();
      for (const v of t.votes ?? []) counts.set(v.verdict, (counts.get(v.verdict) ?? 0) + 1);
      const top = Math.max(0, ...counts.values()) as 0 | 1 | 2 | 3;
      rows.push({
        bug: r.bug,
        testId: t.testId,
        verdict: t.verdict,
        truthCodeBug: original.truth === "code-bug",
        confidence: t.confidence ?? 0,
        agreement: (top === 0 ? 1 : top) as 1 | 2 | 3,
      });
    }
  }
  return rows;
}

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export function confusion(rows: readonly Pick<VerdictRow, "verdict" | "truthCodeBug">[]): Confusion {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const r of rows) {
    const flagged = r.verdict === "code-bug";
    if (flagged && r.truthCodeBug) c.tp++;
    else if (flagged) c.fp++;
    else if (r.truthCodeBug) c.fn++;
    else c.tn++;
  }
  return c;
}

const div = (a: number, b: number) => (b === 0 ? NaN : a / b);

export function precision(c: Confusion): number {
  return div(c.tp, c.tp + c.fp);
}
export function recall(c: Confusion): number {
  return div(c.tp, c.tp + c.fn);
}
export function f1(c: Confusion): number {
  return div(2 * c.tp, 2 * c.tp + c.fp + c.fn);
}
/** Matthews correlation coefficient; 0 when a margin is empty (the usual convention). */
export function mcc(c: Confusion): number {
  const d = Math.sqrt((c.tp + c.fp) * (c.tp + c.fn) * (c.tn + c.fp) * (c.tn + c.fn));
  return d === 0 ? 0 : (c.tp * c.tn - c.fp * c.fn) / d;
}

/** Brier score of the oracle's confidence as a probability that the test reveals a code bug. Lower is better. */
export function brier(rows: readonly VerdictRow[]): number {
  if (rows.length === 0) return NaN;
  const p = (r: VerdictRow) => (r.verdict === "code-bug" ? r.confidence : r.verdict === "test-bug" ? 1 - r.confidence : 0.5);
  return rows.reduce((s, r) => s + (p(r) - (r.truthCodeBug ? 1 : 0)) ** 2, 0) / rows.length;
}

/** Small seeded PRNG (mulberry32): bootstrap intervals are the same on every rebuild. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 95% percentile bootstrap interval of `stat` over `rows`. NaN resamples are skipped. */
export function bootstrapCI<T>(rows: readonly T[], stat: (xs: T[]) => number, iterations = 2000, seed = 42): [number, number] {
  if (rows.length === 0) return [NaN, NaN];
  const next = rng(seed);
  const values: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const sample = Array.from({ length: rows.length }, () => rows[Math.floor(next() * rows.length)]!);
    const v = stat(sample);
    if (!Number.isNaN(v)) values.push(v);
  }
  if (values.length === 0) return [NaN, NaN];
  values.sort((a, b) => a - b);
  const at = (q: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(q * values.length)))]!;
  return [at(0.025), at(0.975)];
}

/**
 * Exact McNemar test (two-sided binomial on the discordant pairs) for paired yes/no outcomes,
 * e.g. "bug detected" by two configurations on the same bugs.
 */
export function mcnemar(a: readonly boolean[], b: readonly boolean[]): { onlyA: number; onlyB: number; p: number } {
  let onlyA = 0;
  let onlyB = 0;
  a.forEach((x, i) => {
    if (x && !b[i]) onlyA++;
    if (!x && b[i]) onlyB++;
  });
  const n = onlyA + onlyB;
  if (n === 0) return { onlyA, onlyB, p: 1 };
  const k = Math.min(onlyA, onlyB);
  let tail = 0;
  for (let i = 0; i <= k; i++) tail += binom(n, i) * 0.5 ** n;
  return { onlyA, onlyB, p: Math.min(1, 2 * tail) };
}

function binom(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

export interface ConfigSummary {
  config: string;
  bugs: number;
  revealed: number;
  detected: number;
  falseAlarms: number;
  /** RQ3: bug-revealing tests later repaired into passing on the buggy code. */
  hidden: number;
  /** All bug-revealing tests (as first written). */
  revealingTests: number;
  meanLine: number;
  meanBranch: number;
  meanCalls: number;
  stopReasons: Record<string, number>;
  labelProblems: number;
}

export function summarizeConfig(config: string, results: readonly BugResult[]): ConfigSummary {
  const mean = (xs: number[]) => (xs.length === 0 ? NaN : xs.reduce((s, x) => s + x, 0) / xs.length);
  const stopReasons: Record<string, number> = {};
  for (const r of results) {
    const k = r.stop?.reason ?? "none";
    stopReasons[k] = (stopReasons[k] ?? 0) + 1;
  }
  return {
    config,
    bugs: results.length,
    revealed: results.filter((r) => r.summary.revealed).length,
    detected: results.filter((r) => r.summary.detected).length,
    falseAlarms: results.reduce((s, r) => s + r.summary.falseAlarms, 0),
    hidden: results.reduce((s, r) => s + r.summary.hidden, 0),
    revealingTests: results.reduce((s, r) => s + r.labelled.filter((v) => v.role === "original" && v.truth === "code-bug").length, 0),
    meanLine: mean(results.flatMap((r) => (r.coverage ? [r.coverage.line] : []))),
    meanBranch: mean(results.flatMap((r) => (r.coverage ? [r.coverage.branch] : []))),
    meanCalls: mean(results.map((r) => r.usage.calls)),
    stopReasons,
    labelProblems: results.filter((r) => r.labelProblem).length,
  };
}
