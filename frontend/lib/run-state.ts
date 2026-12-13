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
  type VerdictEvent,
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
export type TestStatus = "waiting" | "passed" | "failed" | "code-bug" | "test-bug" | "repaired" | "unsure" | "dropped";

export interface TestState extends GeneratedTest {
  round: number;
  status: TestStatus;
  message?: string;
  stack?: string;
  assertion?: { expected: string; actual: string };
  /** Target-file lines this test ran (latest run). */
  coveredLines?: number[];
  verdict?: VerdictEvent;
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
          // A reported code bug is kept and re-run every round as proof; failing again does not reopen it.
          const failedStatus = t.verdict?.verdict === "code-bug" ? "code-bug" : "failed";
          const next: TestState = { ...t, status: r.outcome === "passed" ? (t.repairs > 0 ? "repaired" : "passed") : failedStatus };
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

    case "verdict":
      return {
        ...next,
        tests: withTest(state, e.testId, (t) => ({ ...t, verdict: e, status: e.verdict })),
      };

    case "repair":
      return {
        ...next,
        tests: withTest(state, e.testId, (t) => {
          const base = { ...t, repairs: t.repairs + 1, repairHistory: [...t.repairHistory, e], ...(e.after !== undefined ? { code: e.after } : {}) };
          if (e.outcome === "fixed") return { ...base, status: "repaired" };
          if (e.outcome === "dropped") return { ...base, status: "dropped" };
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

/** Verdict-bearing tests (failed at least once and judged), oldest first. */
export function judgedTests(state: RunState): TestState[] {
  return state.tests.filter((t) => t.verdict !== undefined);
}

export function codeBugs(state: RunState): TestState[] {
  return state.tests.filter((t) => t.verdict?.verdict === "code-bug");
}

export const STEP_LABEL: Record<StepName, string> = {
  analyze: "Analyze",
  generate: "Write tests",
  execute: "Run tests",
  oracle: "Judge failures",
  measure: "Measure coverage",
  decide: "Decide",
};

export const STATUS_LABEL: Record<TestStatus, string> = {
  waiting: "waiting",
  passed: "passed",
  failed: "failed, judging",
  "code-bug": "code bug",
  "test-bug": "test bug, repairing",
  repaired: "test bug, repaired",
  unsure: "unsure",
  dropped: "dropped",
};

export const STOP_LABEL: Record<RunStoppedEvent["reason"], string> = {
  "coverage-target": "coverage reached the target",
  plateau: "coverage stopped improving",
  "round-limit": "the round limit was reached",
  budget: "the call budget was used up",
  quota: "the daily Gemini quota ran out (resumable)",
  cancelled: "you stopped it",
  error: "an error stopped the run",
};
