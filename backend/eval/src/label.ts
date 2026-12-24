/**
 * Automatic ground truth (docs/RESEARCH.md §4): every version of every generated test that
 * ever failed is re-run on the BUGGY and the FIXED version, 3 times each, in Docker.
 *
 *   fails on buggy every time, passes on fixed every time → "code-bug"  (it reveals the real bug)
 *   fails on buggy every time, not always passing on fixed → "test-bug"
 *   passes on buggy every time                            → "passes-on-buggy" (e.g. a repaired version)
 *   different results across repeats                      → "flaky"    (left out of the scores)
 *
 * "Versions" matter for RQ3 (bug hiding): the repair agent may repair a bug-revealing test
 * until it passes on the buggy code. Its original is then "code-bug", its repair "passes-on-buggy".
 */
import { Script } from "node:vm";
import type { RunEvent } from "@testingtool/core";
import type { EngineState, TestSession } from "@testingtool/engine";
import { assembleTestFile, type ProjectContext } from "@testingtool/generator";

export type Truth = "code-bug" | "test-bug" | "passes-on-buggy" | "flaky";
export type Outcome = "passed" | "failed" | "error";

export interface TestVersion {
  testId: string;
  name: string;
  /** "original" = as first generated; then each repair. */
  role: "original" | "repair-1" | "repair-2";
  body: string;
}

export interface LabelledVersion extends TestVersion {
  buggy: Outcome[];
  fixed: Outcome[];
  truth: Truth;
}

/** The truth for one test version from its repeated outcomes. "error" counts as failing. */
export function truthOf(buggy: readonly Outcome[], fixed: readonly Outcome[]): Truth {
  const pass = (o: Outcome) => o === "passed";
  const same = (xs: readonly Outcome[]) => xs.every((x) => pass(x) === pass(xs[0]!));
  if (buggy.length === 0 || fixed.length === 0 || !same(buggy) || !same(fixed)) return "flaky";
  if (pass(buggy[0]!)) return "passes-on-buggy";
  return pass(fixed[0]!) ? "code-bug" : "test-bug";
}

/**
 * The versions to label: every test that ever failed, as first generated and after each repair.
 * Tests that always passed on the buggy code cannot reveal the bug, so they are not re-run.
 */
export function versionsToLabel(state: Pick<EngineState, "tests">, events: readonly RunEvent[]): TestVersion[] {
  const out: TestVersion[] = [];
  for (const t of state.tests) {
    const everFailed = (t.repairs ?? 0) > 0 || t.lastOutcome === "failed";
    if (!everFailed || t.dropReason === "did-not-load") continue;
    const repairs = events
      .filter((e): e is Extract<RunEvent, { type: "repair" }> => e.type === "repair" && e.testId === t.id)
      .sort((a, b) => a.attempt - b.attempt);
    out.push({ testId: t.id, name: t.name, role: "original", body: repairs[0]?.before ?? t.body });
    let last = out.at(-1)!.body;
    for (const r of repairs) {
      if (r.after === undefined || r.after === last) continue;
      out.push({ testId: t.id, name: t.name, role: `repair-${r.attempt}`, body: r.after });
      last = r.after;
    }
  }
  return out;
}

/** Unique Mocha title for a version inside the labelling file. */
export const versionKey = (v: Pick<TestVersion, "testId" | "role">) => `${v.testId}/${v.role}`;

export interface LabelOptions {
  targetFile: string;
  project?: ProjectContext;
  repeats?: number;
  /** One fresh sandbox per version of the code (buggy, fixed). */
  session: (which: "buggy" | "fixed") => TestSession;
}

export interface LabelResult {
  versions: LabelledVersion[];
  /** Set when no version could be run on one side (then no truth is trusted). */
  problem?: string;
}

/** The body is valid JavaScript (it is only parsed here, never run). */
export function compiles(body: string): boolean {
  try {
    new Script(`(async function () {\n${body}\n})`);
    return true;
  } catch {
    return false;
  }
}

/** Run all versions on buggy and fixed, `repeats` times each, and derive each version's truth. */
export async function labelVersions(versions: readonly TestVersion[], opts: LabelOptions): Promise<LabelResult> {
  if (versions.length === 0) return { versions: [] };
  const repeats = opts.repeats ?? 3;
  // A version with a syntax error can pass on neither side, and one such body would stop the whole file from loading.
  const valid = versions.filter((v) => compiles(v.body));
  const fileOf = (vs: readonly TestVersion[]) => assembleTestFile(opts.targetFile, vs.map((v) => ({ name: versionKey(v), body: v.body })), opts.project);
  const file = fileOf(valid);
  const outcomes: Record<"buggy" | "fixed", Map<string, Outcome[]>> = { buggy: new Map(), fixed: new Map() };
  for (const which of ["buggy", "fixed"] as const) {
    const session = opts.session(which);
    try {
      await session.prepare();
      for (let i = 0; i < repeats; i++) {
        const run = await session.run(file);
        const cases = [...run.cases];
        if (!run.reportFound) {
          // One test can take the whole process down (Express bug 11: an assertion thrown inside a
          // callback). Run each version in a file of its own, so a crash counts only against itself.
          let anyReport = false;
          if (valid.length > 1) {
            for (const v of valid) {
              const alone = await session.run(fileOf([v]));
              anyReport ||= alone.reportFound;
              cases.push(...alone.cases);
            }
          }
          if (!anyReport) return { versions: [], problem: `The labelling file did not load on the ${which} version:\n${run.stderrTail}` };
        }
        const byTitle = new Map(cases.map((c) => [c.title, c.outcome]));
        for (const v of versions) {
          const k = versionKey(v);
          const list = outcomes[which].get(k) ?? [];
          list.push(byTitle.get(k) === "passed" ? "passed" : byTitle.has(k) ? "failed" : "error");
          outcomes[which].set(k, list);
        }
      }
    } finally {
      await session.dispose();
    }
  }
  return {
    versions: versions.map((v) => {
      const buggy = outcomes.buggy.get(versionKey(v)) ?? [];
      const fixed = outcomes.fixed.get(versionKey(v)) ?? [];
      return { ...v, buggy, fixed, truth: truthOf(buggy, fixed) };
    }),
  };
}
