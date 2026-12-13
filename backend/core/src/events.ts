/**
 * The event contract: every message a run sends while it works.
 *
 * The engine emits these events. The API forwards them over SSE, one JSON
 * object per message. The UI reads them to draw the live view. The fake-data
 * fixture used to build the UI is a recorded list of exactly these events,
 * so switching the UI from mock to the real API changes nothing else.
 *
 * Every event shares `runId`, `seq` (1, 2, 3… in send order) and `at`
 * (ISO time). The `type` field tells TypeScript which shape the rest has.
 */

// ── Building blocks ────────────────────────────────────────────────

/** The six steps of one round, in order. */
export const STEPS = ["analyze", "generate", "execute", "oracle", "measure", "decide"] as const;
export type StepName = (typeof STEPS)[number];

export type TestKind = "unit" | "api";

/** What the oracle decided about one failing test. */
export type VerdictKind = "code-bug" | "test-bug" | "unsure";

/** Why the loop ended. Only fixed rules end it, never the AI's own judgement. */
export type StopReason =
  | "coverage-target" // line AND branch coverage reached the target
  | "plateau" //         coverage gained < 1 point for 2 rounds in a row
  | "round-limit" //     the maximum number of rounds was used
  | "budget" //          the call/token budget for this run was used
  | "quota" //           the Gemini daily quota ran out; resumable from the checkpoint
  | "cancelled" //       the user stopped it
  | "error"; //          something broke; see run.failed

export type RunInput =
  | { kind: "paste"; fileName: string }
  | { kind: "git"; url: string; ref?: string; filePath: string };

export interface RunSettings {
  coverageTarget: number; // percent, e.g. 90
  maxRounds: number; //      e.g. 6
  testKinds: TestKind[];
  /** Keep going until every documented promise has a test (default true). False = code coverage only (the ablation). */
  intentCoverage?: boolean;
  /** Judge each failing test with the intent-aware oracle (default true). False = repair every failure (the no-oracle baseline). */
  oracle?: boolean;
}

export interface GeneratedTest {
  id: string;
  name: string;
  kind: TestKind;
  code: string;
}

export interface TestResult {
  testId: string;
  outcome: "passed" | "failed" | "error";
  message?: string; // assertion message or error output when not passed
  durationMs: number;
  /** Stack trace of a failure. */
  stack?: string;
  /** For assertion failures: what the test expected and what it got, as text. */
  assertion?: { expected: string; actual: string };
  /** Lines of the target file this test executed. Input to fault localization. */
  coveredLines?: number[];
}

/** One line ranked by fault localization. */
export interface SuspiciousLine {
  line: number;
  score: number; // 0–1, higher = more suspicious
}

/** One of the oracle's three independent votes. */
export interface Vote {
  verdict: VerdictKind;
  confidence: number; // 0–1
}

/** Where a piece of intent came from. The function body is never a source. */
export type IntentSource = "signature" | "name" | "jsdoc" | "comment" | "readme" | "openapi" | "route-doc";

export interface Coverage {
  line: number; //   percent
  branch: number; // percent
}

// ── The events ─────────────────────────────────────────────────────

interface EventBase {
  runId: string;
  seq: number;
  at: string; // ISO 8601
}

export interface RunStartedEvent extends EventBase {
  type: "run.started";
  input: RunInput;
  settings: RunSettings;
  model: string; // exact Gemini model id, also in the RunManifest
}

export interface StepStartedEvent extends EventBase {
  type: "step.started";
  round: number;
  step: StepName;
}

export interface StepFinishedEvent extends EventBase {
  type: "step.finished";
  round: number;
  step: StepName;
  durationMs: number;
}

export interface TestsGeneratedEvent extends EventBase {
  type: "tests.generated";
  round: number;
  tests: GeneratedTest[];
}

export interface TestsExecutedEvent extends EventBase {
  type: "tests.executed";
  round: number;
  results: TestResult[];
}

export interface VerdictEvent extends EventBase {
  type: "verdict";
  round: number;
  testId: string;
  verdict: VerdictKind; // majority of the votes; a 1-1-1 split is "unsure"
  votes: [Vote, Vote, Vote];
  confidence: number; //  0–1, average confidence of the winning votes
  evidence: string; //    plain-language reason
  intent: { summary: string; sources: IntentSource[] };
  testExpects: string; // what the test asserted
  expected: string; //    what the intent says should happen
  actual: string; //      what the code really did
}

export interface RepairEvent extends EventBase {
  type: "repair";
  round: number;
  testId: string;
  attempt: 1 | 2;
  outcome: "fixed" | "still-failing" | "dropped";
  /** The test code before and after this repair. */
  before?: string;
  after?: string;
}

export interface CoverageEvent extends EventBase {
  type: "coverage";
  round: number;
  coverage: Coverage;
  uncoveredLines: number[];
  /** Lines that ran (all their branches too). */
  coveredLines?: number[];
  /** Lines that ran, but at least one of their branches never did. */
  partialLines?: number[];
  /** Intent coverage: documented promises checked by at least one test that ran the unit. */
  intent?: { covered: number; total: number; pct: number; open: string[] };
}

/**
 * "Where did it go wrong": lines ranked by spectrum-based fault localization
 * over this run's tests (failing = judged code bug, passing = passed or repaired).
 * Sent after the verdicts of a round that found code bugs.
 */
export interface LocalizationEvent extends EventBase {
  type: "localization";
  round: number;
  /** The code-bug tests this ranking explains. */
  testIds: string[];
  method: "ochiai";
  /** Most suspicious first, at most 5. */
  suspicious: SuspiciousLine[];
}

export interface BudgetEvent extends EventBase {
  type: "budget";
  calls: number;
  inputTokens: number;
  outputTokens: number;
  dailyCallsRemaining: number | null; // null when unknown
}

export interface RunStoppedEvent extends EventBase {
  type: "run.stopped";
  reason: StopReason;
  rounds: number;
  finalCoverage: Coverage;
}

export interface RunFailedEvent extends EventBase {
  type: "run.failed";
  message: string;
  step?: StepName;
}

export type RunEvent =
  | RunStartedEvent
  | StepStartedEvent
  | StepFinishedEvent
  | TestsGeneratedEvent
  | TestsExecutedEvent
  | VerdictEvent
  | RepairEvent
  | CoverageEvent
  | LocalizationEvent
  | BudgetEvent
  | RunStoppedEvent
  | RunFailedEvent;

export type RunEventType = RunEvent["type"];

export const EVENT_TYPES = [
  "run.started",
  "step.started",
  "step.finished",
  "tests.generated",
  "tests.executed",
  "verdict",
  "repair",
  "coverage",
  "localization",
  "budget",
  "run.stopped",
  "run.failed",
] as const satisfies readonly RunEventType[];

/** Compile-time check: EVENT_TYPES lists every event type, no more, no less. */
type _AllListed = Exclude<RunEventType, (typeof EVENT_TYPES)[number]> extends never ? true : never;
const _allListed: _AllListed = true;
void _allListed;

// ── Reading events that arrive as JSON ─────────────────────────────

/**
 * A light check for data arriving over SSE or from a fixture file.
 * It confirms the envelope (type, runId, seq, at), not every field.
 * Both ends compile against these same types, so a full schema check
 * would only repeat what TypeScript already guarantees.
 */
export function isRunEvent(value: unknown): value is RunEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v["type"] === "string" &&
    (EVENT_TYPES as readonly string[]).includes(v["type"]) &&
    typeof v["runId"] === "string" &&
    typeof v["seq"] === "number" &&
    typeof v["at"] === "string"
  );
}

/** Use in the `default` branch of a switch over event types: it stops compiling if a type is left unhandled. */
export function assertNever(x: never): never {
  throw new Error(`Unhandled event: ${JSON.stringify(x)}`);
}
