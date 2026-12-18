/**
 * The paper's numbers, computed from the per-bug result files.
 * Pure functions only: every table can be rebuilt from backend/eval/results with one command.
 */
import type { BugResult } from "./run-bug.ts";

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
