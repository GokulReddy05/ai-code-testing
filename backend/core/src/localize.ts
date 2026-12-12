/**
 * Spectrum-based fault localization with the Ochiai formula.
 *
 * Idea: a line that is run by the failing tests, and rarely by the passing
 * ones, is suspicious. For each line:
 *
 *   score = failed(line) / sqrt( totalFailed × (failed(line) + passed(line)) )
 *
 * failed(line) = failing tests that ran the line, passed(line) = passing tests
 * that ran it. Scores are 0–1. 1 means "run by every failing test, by no passing one".
 *
 * Which tests count is decided by the caller (TestingTool's rule):
 * failing = judged "code bug"; passing = passed, or repaired and then passed.
 * Test-bug and unsure failures are left out: they don't point at the code.
 *
 * Known limitation: it ranks lines that RAN. A bug that is missing code
 * (a forgotten check) is pointed at by the lines around the gap.
 */
import type { SuspiciousLine } from "./events.ts";

export interface TestSpectrum {
  failed: boolean;
  coveredLines: readonly number[];
}

export function ochiai(tests: readonly TestSpectrum[], limit = 5): SuspiciousLine[] {
  const totalFailed = tests.filter((t) => t.failed).length;
  if (totalFailed === 0) return [];

  const failedBy = new Map<number, number>();
  const passedBy = new Map<number, number>();
  for (const t of tests) {
    const bucket = t.failed ? failedBy : passedBy;
    for (const line of new Set(t.coveredLines)) bucket.set(line, (bucket.get(line) ?? 0) + 1);
  }

  const ranked: SuspiciousLine[] = [];
  for (const [line, f] of failedBy) {
    const p = passedBy.get(line) ?? 0;
    const score = f / Math.sqrt(totalFailed * (f + p));
    ranked.push({ line, score: Math.round(score * 1000) / 1000 });
  }
  ranked.sort((a, b) => b.score - a.score || a.line - b.line);
  return ranked.slice(0, limit);
}

/**
 * Where the first truly faulty line lands in a ranking: 1-based rank, or null if absent.
 * Ties count pessimistically (the faulty line is assumed to come last among equal scores),
 * which is the conservative convention in fault-localization studies.
 */
export function rankOfFirst(ranking: readonly SuspiciousLine[], faultyLines: readonly number[]): number | null {
  const faulty = new Set(faultyLines);
  let best: number | null = null;
  for (const hit of ranking.filter((r) => faulty.has(r.line))) {
    const worseOrEqual = ranking.filter((r) => r.score >= hit.score).length;
    if (best === null || worseOrEqual < best) best = worseOrEqual;
  }
  return best;
}
