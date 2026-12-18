/**
 * Turns the stream of run events into what the screens show.
 * A pure function: (state, event) → new state. The switch must handle every
 * event type, or `assertNever` stops compilation.
 */
import {
  assertNever,
  STEPS,
  type BudgetEvent,
  type Coverage,
  type GeneratedTest,
  type LocalizationEvent,
  type RepairEvent,
  type RunEvent,
  type RunStartedEvent,
  type RunStoppedEvent,
  type StepName,
} from "@testingtool/core";

export type StepStatus = "pending" | "running" | "done";

export interface StepState {
  step: StepName;
  status: StepStatus;
  /** Client clock time when the step started (for the live timer). */
  startedAt?: number;
  durationMs?: number;
}

export interface RoundState {
  round: number;
  steps: StepState[];
  coverage?: Coverage;
}

/** What a test is right now, from the user's point of view. */
export type TestStatus = "waiting" | "passed" | "failed" | "repaired" | "possible-bug" | "broken" | "not-run";

export interface TestState extends GeneratedTest {
  round: number;
  status: TestStatus;
  message?: string;
  stack?: string;
  assertion?: { expected: string; actual: string };
  /** Target-file lines this test ran (latest run). */
  coveredLines?: number[];
  repairs: number;
  /** Every repair attempt, with the code before and after. */
  repairHistory: RepairEvent[];
}

/** The latest line status of the target file, for the editor gutter. */
export interface LineStatusState {
  covered: number[];
  partial: number[];
  missed: number[];
}

export interface RunState {
  runId: string | null;
  started?: RunStartedEvent;
  rounds: RoundState[];
  tests: TestState[];
  coverage: Array<{ round: number } & Coverage>;
  budget?: BudgetEvent;
  lineStatus?: LineStatusState;
  /** Fault localization results, newest last (kept for evaluation data; not shown in the UI). */
  localizations: LocalizationEvent[];
  stopped?: RunStoppedEvent;
  failed?: { message: string; step?: StepName };
  lastSeq: number;
}

export const EMPTY_RUN: RunState = { runId: null, rounds: [], tests: [], coverage: [], localizations: [], lastSeq: 0 };

function emptyRound(round: number): RoundState {
  return { round, steps: STEPS.map((step) => ({ step, status: "pending" as const })) };
}

function withRound(state: RunState, round: number, update: (r: RoundState) => RoundState): RoundState[] {
  const rounds = [...state.rounds];
  let i = rounds.findIndex((r) => r.round === round);
  if (i < 0) {
    rounds.push(emptyRound(round));
    rounds.sort((a, b) => a.round - b.round);
    i = rounds.findIndex((r) => r.round === round);
  }
  rounds[i] = update(rounds[i]!);
  return rounds;
}

function withStep(r: RoundState, step: StepName, update: (s: StepState) => StepState): RoundState {
  return { ...r, steps: r.steps.map((s) => (s.step === step ? update(s) : s)) };
}

function withTest(state: RunState, id: string, update: (t: TestState) => TestState): TestState[] {
  return state.tests.map((t) => (t.id === id ? update(t) : t));
}

export function reduce(state: RunState, e: RunEvent, now: number = Date.now()): RunState {
  if (e.seq <= state.lastSeq) return state; // already applied (replayed stream)
  const next: RunState = { ...state, runId: e.runId, lastSeq: e.seq };

  switch (e.type) {
    case "run.started":
      return { ...next, started: e };

    case "step.started":
      return {
        ...next,
        rounds: withRound(state, e.round, (r) => withStep(r, e.step, (s) => ({ ...s, status: "running", startedAt: now }))),
      };

    case "step.finished":
      return {
        ...next,
        rounds: withRound(state, e.round, (r) =>
          withStep(r, e.step, (s) => ({ ...s, status: "done", durationMs: e.durationMs })),
        ),
      };

    case "tests.generated":
      return {
        ...next,
        tests: [...state.tests, ...e.tests.map((t): TestState => ({ ...t, round: e.round, status: "waiting", repairs: 0, repairHistory: [] }))],
      };

    case "tests.executed": {
      let tests = state.tests;
      for (const r of e.results) {
        tests = tests.map((t) => {
          if (t.id !== r.testId) return t;
          // A possible bug is kept and re-run every round as proof; failing again does not reopen it.
          const failedStatus = t.status === "possible-bug" ? "possible-bug" : "failed";
          // "error": the test never ran (the test file did not load). It is not a result about the code.
          const status: TestStatus = r.outcome === "passed" ? (t.repairs > 0 ? "repaired" : "passed") : r.outcome === "error" && t.status !== "possible-bug" ? "not-run" : failedStatus;
          const next: TestState = { ...t, status };
          if (r.coveredLines !== undefined) next.coveredLines = r.coveredLines;
          if (r.outcome !== "passed") {
            if (r.message !== undefined) next.message = r.message;
            if (r.stack !== undefined) next.stack = r.stack;
            if (r.assertion !== undefined) next.assertion = r.assertion;
          }
          return next;
        });
      }
      return { ...next, tests };
    }

    case "repair":
      return {
        ...next,
        tests: withTest(state, e.testId, (t) => {
          const base = { ...t, repairs: t.repairs + 1, repairHistory: [...t.repairHistory, e], ...(e.after !== undefined ? { code: e.after } : {}) };
          if (e.outcome === "fixed") return { ...base, status: "repaired" };
          if (e.outcome === "possible-bug") return { ...base, status: "possible-bug" };
          if (e.outcome === "broken-test") return { ...base, status: "broken" };
          return base;
        }),
      };

    case "coverage":
      return {
        ...next,
        rounds: withRound(state, e.round, (r) => ({ ...r, coverage: e.coverage })),
        lineStatus: { covered: e.coveredLines ?? [], partial: e.partialLines ?? [], missed: e.uncoveredLines },
        coverage: [...state.coverage.filter((c) => c.round !== e.round), { round: e.round, ...e.coverage }].sort(
          (a, b) => a.round - b.round,
        ),
      };

    case "localization":
      return { ...next, localizations: [...state.localizations, e] };

    case "budget":
      return { ...next, budget: e };

    case "run.stopped":
      return { ...next, stopped: e };

    case "run.failed": {
      const failed: RunState["failed"] = { message: e.message };
      if (e.step !== undefined) failed.step = e.step;
      return { ...next, failed };
    }

    default:
      return assertNever(e);
  }
}

export function reduceAll(events: readonly RunEvent[], now?: number): RunState {
  return events.reduce((s, e) => reduce(s, e, now), EMPTY_RUN);
}

/** Tests still failing after 2 repairs: probably a bug in the code. Oldest first. */
export function possibleBugs(state: RunState): TestState[] {
  return state.tests.filter((t) => t.status === "possible-bug");
}

export const STEP_LABEL: Record<StepName, string> = {
  analyze: "Read the code",
  generate: "Write tests",
  execute: "Run tests",
  repair: "Fix failing tests",
  measure: "Measure code tested",
  decide: "Stop or go on",
};

/** Plain words for a test's state (docs/UI-DESIGN.md 3c). */
export const STATUS_LABEL: Record<TestStatus, string> = {
  waiting: "Not run yet",
  passed: "Works",
  failed: "Checking…",
  repaired: "Works (the test was fixed)",
  "possible-bug": "Doesn't work",
  broken: "Broken test, removed",
  "not-run": "Could not run",
};

/**
 * Which filter a status belongs to on the Test results tab. Each test is one condition;
 * a broken test (it crashed by itself and never tested the code) is not a condition.
 */
export type ResultFilter = "all" | "works" | "fails";
export function inFilter(status: TestStatus, f: ResultFilter): boolean {
  if (status === "broken") return false;
  if (f === "all") return true;
  if (f === "works") return status === "passed" || status === "repaired";
  return status === "possible-bug";
}

export interface RunCounts {
  /** Conditions tested (every test except broken ones). */
  conditions: number;
  works: number;
  /** Conditions where the code doesn't work: the possible bugs. */
  fails: number;
  broken: number;
  /** Tests that never ran because the test file could not load the code. */
  notRun: number;
}

export function countTests(run: RunState): RunCounts {
  const n = (f: ResultFilter) => run.tests.filter((t) => inFilter(t.status, f)).length;
  const notRun = run.tests.filter((t) => t.status === "not-run").length;
  return { conditions: n("all") - notRun, works: n("works"), fails: n("fails"), broken: run.tests.filter((t) => t.status === "broken").length, notRun };
}

/** One block of the results: a function (or route) and the conditions tested on it. */
export interface FunctionGroup {
  name: string;
  tests: TestState[];
  works: number;
  /** Conditions with a final result (works or doesn't). */
  decided: number;
}

/** Conditions grouped by the function each test targets, in order of first appearance. Broken tests are left out. */
export function byFunction(tests: readonly TestState[]): FunctionGroup[] {
  const groups = new Map<string, TestState[]>();
  for (const t of tests) {
    if (t.status === "broken") continue;
    const name = t.targets?.[0] ?? "Other tests";
    groups.set(name, [...(groups.get(name) ?? []), t]);
  }
  return [...groups].map(([name, ts]) => ({
    name,
    tests: ts,
    works: ts.filter((t) => inFilter(t.status, "works")).length,
    decided: ts.filter((t) => inFilter(t.status, "works") || inFilter(t.status, "fails")).length,
  }));
}

/** The one sentence at the top of a run: the answer to "is my code OK?". */
export function resultSentence(run: RunState): { text: string; tone: "bug" | "neutral" | "failed" } {
  const c = countTests(run);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (run.failed) return { text: `The run stopped with an error: ${run.failed.message}`, tone: "failed" };
  if (!run.stopped) {
    const round = run.rounds.at(-1)?.round ?? 0;
    return { text: round > 0 ? `Running: round ${round} of up to ${run.started?.settings.maxRounds ?? 6}. Results appear as tests finish.` : "Starting: reading your code…", tone: "neutral" };
  }
  if (c.conditions === 0) return { text: c.notRun > 0 ? "Nothing was tested: the tests could not load your code." : c.broken > 0 ? "Nothing was tested: the tests the AI wrote did not work." : "No conditions could be tested.", tone: "failed" };
  if (c.fails > 0) {
    return { text: `Your code works in ${c.works} of ${plural(c.conditions, "condition", "conditions")} tested. ${plural(c.fails, "possible bug", "possible bugs")}.`, tone: "bug" };
  }
  return { text: `Your code works in all ${plural(c.conditions, "condition", "conditions")} tested.`, tone: "neutral" };
}

export const STOP_LABEL: Record<RunStoppedEvent["reason"], string> = {
  "coverage-target": "enough of the code was tested",
  plateau: "new tests stopped adding coverage",
  "round-limit": "the round limit was reached",
  budget: "the call budget was used up",
  quota: "the daily Gemini quota ran out (resumable)",
  cancelled: "you stopped it",
  error: "an error stopped the run",
};
