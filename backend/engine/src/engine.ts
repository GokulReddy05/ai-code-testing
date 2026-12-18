/**
 * The recursive loop. One round = six steps:
 *   analyze → generate → execute → oracle → measure → decide
 * and rounds repeat until a FIXED stop rule holds (coverage target, plateau, round limit,
 * call budget, daily quota). After every step the whole state is saved, so a run stopped by
 * the quota can resume tomorrow from exactly that step.
 *
 * The steps are run as a LangGraph graph (graph.ts): each step is one agent node
 * (analyzer, test_writer, runner, repairer, measure, decide), and after "decide" the graph
 * loops back for another round or ends.
 *
 * Every step sends the same events the UI already reads (backend/core/src/events.ts).
 *
 * The oracle step (M3) judges each newly failing test once (backend/oracle):
 *   code bug → "reported": kept as the bug report, never repaired
 *   test bug → repaired (at most 2 tries, re-run in the same round), dropped if still failing
 *   unsure   → "set-aside": no longer run, but listed
 * With settings.oracle === false (the no-oracle baseline) every failure is repaired instead.
 */
import { Script } from "node:vm";
import { analyzeFile, intentClauses } from "@testingtool/analyzer";
import { STEPS, type Coverage, type RunEvent, type RunInput, type RunSettings, type StepName, type StopReason, type TestResult } from "@testingtool/core";
import { assembleTestFile, BudgetError, InvalidResponseError, QuotaError, type GeneratedTestDraft, type ProjectContext, type RepairTestInput, type Usage, type WriteTestsInput } from "@testingtool/generator";
import type { Judgement, OracleCase } from "@testingtool/oracle";
import type { EngineState, EngineTest, RunStore } from "./checkpoint.ts";
import type { RoundRun, TestSession } from "./session.ts";
import { runGraph } from "./graph.ts";
import { decideStop, DEFAULT_STOP_RULES } from "./stop-rules.ts";

/** What the engine needs from the generator (the real one, or a fake in tests). */
export interface TestWriter {
  readonly model: string;
  readonly usage: Usage;
  writeTests(input: WriteTestsInput): Promise<GeneratedTestDraft[]>;
  repairTest(input: RepairTestInput): Promise<{ body: string; note: string }>;
  dailyCallsRemaining(): number | null;
  manifest(): unknown;
}

/** What the engine needs from the oracle (the real one, or a fake in tests). */
export interface TestJudge {
  judge(c: OracleCase): Promise<Judgement>;
}

/** At most this many repairs per test. */
export const MAX_REPAIRS = 2;

/**
 * How failing tests are handled:
 * - judge:      the intent-aware oracle decides (the full tool)
 * - repair-all: every failure is repaired (settings.oracle === false, the no-oracle baseline)
 * - record:     failures are only recorded (no judge was given; the M2 behaviour)
 */
export type OracleMode = "judge" | "repair-all" | "record";

export interface EngineOptions {
  runId: string;
  input: RunInput;
  /** The file under test, as the user wrote it (the analyzer and the prompts see this). */
  source: string;
  targetFile: string;
  readme?: string;
  /** Project mode (a repo, not a pasted file): tests may also use the package itself and its dev tools. */
  project?: ProjectContext;
  settings: RunSettings;
  maxTestsPerRound?: number;
  writer: TestWriter;
  /** The oracle. Required for the full tool; without it (and with settings.oracle not false) failures are only recorded. */
  judge?: TestJudge;
  session: TestSession;
  store?: RunStore;
  onEvent?: (e: RunEvent) => void;
  now?: () => Date;
  /** Extra facts for the manifest, e.g. the Docker image and our git commit. */
  manifestExtras?: Record<string, unknown>;
}

type Body<E> = E extends RunEvent ? Omit<E, "runId" | "seq" | "at"> : never;

/** A body that won't even parse would break the whole test file, so it never gets in. */
function compiles(body: string): boolean {
  try {
    new Script(`(async function () {\n${body}\n})`);
    return true;
  } catch {
    return false;
  }
}

function nextStep(round: number, step: StepName): { round: number; step: StepName } {
  const i = STEPS.indexOf(step);
  return i < STEPS.length - 1 ? { round, step: STEPS[i + 1]! } : { round: round + 1, step: STEPS[0] };
}

/**
 * Intent coverage: a promise counts as checked only if some test that ran CLAIMS it and that
 * test actually executed at least one line of the promised unit. The model's claim alone is not enough.
 */
export function measureIntent(state: EngineState): { covered: number; total: number; pct: number; open: string[] } {
  const ranges = new Map(state.units.map((u) => [u.name, [u.startLine, u.endLine] as const]));
  const open: string[] = [];
  for (const clause of state.clauses) {
    const range = ranges.get(clause.unit);
    const checked = state.tests.some(
      (t) =>
        (t.state === "active" || t.state === "reported") &&
        (t.lastOutcome === "passed" || t.lastOutcome === "failed") &&
        t.checks.includes(clause.id) &&
        range !== undefined &&
        (t.lastLines ?? []).some((l) => l >= range[0] && l <= range[1]),
    );
    if (!checked) open.push(clause.id);
  }
  const total = state.clauses.length;
  const covered = total - open.length;
  return { covered, total, pct: total === 0 ? 100 : Math.round((covered / total) * 10_000) / 100, open };
}

export function initialState(opts: Pick<EngineOptions, "runId" | "input" | "settings" | "targetFile">): EngineState {
  return {
    version: 1,
    runId: opts.runId,
    input: opts.input,
    settings: opts.settings,
    targetFile: opts.targetFile,
    next: { round: 1, step: "analyze" },
    units: [],
    clauses: [],
    tests: [],
    history: [],
    intentHistory: [],
    openClauses: [],
    lineStatus: null,
    stop: null,
    seq: 0,
    nextTestNumber: 1,
  };
}

/** Run (or resume) the loop until a stop rule holds. Returns the final state. */
export async function runEngine(opts: EngineOptions, resume?: EngineState): Promise<EngineState> {
  const state: EngineState = resume ? structuredClone(resume) : initialState(opts);
  if (resume) state.stop = null; // a resumed run continues from `next`
  const now = opts.now ?? (() => new Date());
  const maxTests = opts.maxTestsPerRound ?? 6;
  const useIntent = opts.settings.intentCoverage !== false;
  const knownClauses = () => new Set(state.clauses.map((c) => c.id));
  const oracleMode: OracleMode = opts.settings.oracle === false ? "repair-all" : opts.judge ? "judge" : "record";
  // Set by executeSuite (also from inside the oracle step), read by the measure step.
  let lastRun = null as RoundRun | null;

  const emit = (body: Body<RunEvent>) => {
    state.seq += 1;
    const e = { ...body, runId: state.runId, seq: state.seq, at: now().toISOString() } as RunEvent;
    opts.store?.appendEvent(e);
    opts.onEvent?.(e);
  };
  const save = () => opts.store?.saveState(state);

  const stop = (reason: StopReason, message?: string) => {
    state.stop = message === undefined ? { reason } : { reason, message };
    emit({ type: "run.stopped", reason, rounds: state.history.length, finalCoverage: state.history.at(-1) ?? { line: 0, branch: 0 } });
    save();
  };

  if (!resume) {
    opts.store?.saveManifest({
      engine: "@testingtool/engine@0.1.0",
      runId: state.runId,
      createdAt: now().toISOString(),
      input: opts.input,
      targetFile: opts.targetFile,
      settings: opts.settings,
      stopRules: { ...DEFAULT_STOP_RULES, requireIntent: opts.settings.intentCoverage !== false, coverageTarget: opts.settings.coverageTarget, maxRounds: opts.settings.maxRounds },
      maxTestsPerRound: maxTests,
      oracle: { mode: oracleMode, maxRepairs: MAX_REPAIRS },
      generator: opts.writer.manifest(),
      ...opts.manifestExtras,
    });
    emit({ type: "run.started", input: opts.input, settings: opts.settings, model: opts.writer.model });
    save();
  }

  /** Run every test still in the suite (active and reported) once, and record each outcome. */
  const executeSuite = async (round: number): Promise<void> => {
    const inSuite = state.tests.filter((t) => t.state === "active" || t.state === "reported");
    const file = assembleTestFile(opts.targetFile, inSuite.map((t) => ({ name: t.name, body: t.body })), opts.project);
    lastRun = await opts.session.run(file);
    const run = lastRun;
    const byName = new Map(run.cases.map((c) => [c.title, c]));
    const results: TestResult[] = inSuite.map((t) => {
      const c = byName.get(t.name);
      if (!run.reportFound || !c) {
        t.lastOutcome = "error";
        return { testId: t.id, outcome: "error", durationMs: 0, message: run.reportFound ? "The test did not run." : `The test file did not load:\n${run.stderrTail}` };
      }
      t.lastOutcome = c.outcome === "passed" ? "passed" : "failed";
      const r: TestResult = { testId: t.id, outcome: t.lastOutcome, durationMs: c.durationMs };
      if (c.message !== undefined) r.message = c.message;
      if (c.stack !== undefined) r.stack = c.stack;
      if (c.assertion !== undefined) r.assertion = c.assertion;
      if (t.lastOutcome === "failed") {
        t.lastFailure = { message: c.message ?? "The test failed.", ...(c.assertion ? { expected: c.assertion.expected, actual: c.assertion.actual } : {}) };
      } else delete t.lastFailure;
      const lines = c.linesByFile?.[opts.targetFile];
      if (lines) r.coveredLines = lines;
      t.lastLines = lines ?? [];
      return r;
    });
    // If the whole file failed to load, this round's new tests are the likely cause: drop them.
    if (!run.reportFound) {
      for (const t of inSuite) {
        if (t.round === round) {
          t.state = "dropped";
          t.dropReason = "did-not-load";
        }
      }
    }
    emit({ type: "tests.executed", round, results });
  };

  /** Everything the oracle may know about one failing test: intent of the units it targets, never their source. */
  const caseFor = (t: EngineTest): OracleCase => {
    const callable = state.units.filter((u) => u.kind !== "route");
    const targeted = callable.filter((u) => t.targets.includes(u.name));
    const units = targeted.length > 0 ? targeted : callable;
    const names = new Set(units.map((u) => u.name));
    return {
      fileName: opts.targetFile,
      units,
      exportedNames: callable.filter((u) => u.exported && !u.name.includes(".")).map((u) => u.name),
      clauses: state.clauses.filter((c) => names.has(c.unit)),
      test: { name: t.name, body: t.body },
      failure: t.lastFailure ?? { message: "The test failed." },
      ...(opts.project ? { project: opts.project } : {}),
    };
  };

  /**
   * Judge each newly failing test, then repair the test bugs and re-run, up to MAX_REPAIRS times.
   * Safe to repeat after a quota stop: a test is judged only once (its verdict is saved), and
   * repeated AI calls come from the cache.
   */
  const oracleStep = async (round: number): Promise<void> => {
    if (oracleMode === "record") return;
    for (let pass = 0; pass < MAX_REPAIRS; pass++) {
      const toRepair: EngineTest[] = [];
      for (const t of state.tests.filter((x) => x.state === "active" && x.lastOutcome === "failed")) {
        if (oracleMode === "judge" && t.verdict === undefined) {
          const j = await opts.judge!.judge(caseFor(t));
          t.verdict = j.verdict;
          t.judgement = j;
          const { prediction: _p, reasons: _r, ...shown } = j;
          emit({ type: "verdict", round, testId: t.id, ...shown });
          if (j.verdict === "code-bug") t.state = "reported";
          if (j.verdict === "unsure") t.state = "set-aside";
          save();
        }
        if (t.state === "active" && (t.repairs ?? 0) < MAX_REPAIRS) toRepair.push(t);
      }
      if (toRepair.length === 0) return;

      const attempts: Array<{ t: EngineTest; attempt: 1 | 2; before: string }> = [];
      for (const t of toRepair) {
        const units = caseFor(t).units;
        const fix = await opts.writer.repairTest({
          fileName: opts.targetFile,
          source: opts.source,
          testName: t.name,
          body: t.body,
          failure: t.lastFailure ?? { message: "The test failed." },
          verdictEvidence:
            oracleMode === "judge" ? (t.judgement?.evidence ?? "") : "No judge in this run: every failing test is treated as wrong and repaired.",
          intentSummary: units.map((u) => u.intent.summary ?? u.intent.signature).join(" / "),
          ...(opts.project ? { project: opts.project } : {}),
        });
        const attempt = ((t.repairs ?? 0) + 1) as 1 | 2;
        t.repairs = attempt;
        const before = t.body;
        if (compiles(fix.body)) t.body = fix.body;
        attempts.push({ t, attempt, before });
      }

      await executeSuite(round);
      for (const { t, attempt, before } of attempts) {
        const fixed = t.lastOutcome === "passed";
        const outcome = fixed ? "fixed" : attempt >= MAX_REPAIRS ? "dropped" : "still-failing";
        if (outcome === "dropped") {
          t.state = "dropped";
          t.dropReason = "repair-failed";
        }
        emit({ type: "repair", round, testId: t.id, attempt, outcome, before, after: t.body });
      }
      save();
    }
  };

  try {
    await opts.session.prepare();
  } catch (e) {
    emit({ type: "run.failed", message: e instanceof Error ? e.message : String(e) });
    stop("error", e instanceof Error ? e.message : String(e));
    return state;
  }

  try {
    /** One agent's turn: the graph (graph.ts) calls this for the node it has reached. */
    const runStep = async (expected: StepName): Promise<void> => {
      if (!state.next || state.next.step !== expected) throw new Error(`Graph reached "${expected}" but the run is at "${state.next?.step ?? "stopped"}".`);
      const { round, step } = state.next;
      const started = Date.now();
      emit({ type: "step.started", round, step });

      switch (step) {
        case "analyze": {
          if (state.units.length === 0) {
            state.units = analyzeFile(opts.targetFile, opts.source, opts.readme === undefined ? {} : { readme: opts.readme });
            state.clauses = intentClauses(state.units);
            state.openClauses = state.clauses.map((c) => c.id);
          }
          break;
        }

        case "generate": {
          const uncovered = state.lineStatus ? [...state.lineStatus.missed, ...state.lineStatus.partial].sort((a, b) => a - b) : [];
          let drafts: GeneratedTestDraft[] = [];
          try {
            drafts = await opts.writer.writeTests({
              fileName: opts.targetFile,
              source: opts.source,
              units: state.units,
              uncoveredLines: round === 1 ? [] : uncovered,
              existingTestNames: state.tests.map((t) => t.name),
              maxTests,
              ...(useIntent ? { openClauses: state.clauses.filter((c) => state.openClauses.includes(c.id)) } : {}),
              ...(opts.project ? { project: opts.project } : {}),
            });
          } catch (e) {
            if (!(e instanceof InvalidResponseError)) throw e;
            // An unusable reply costs this round its new tests; the loop goes on (and may plateau).
          }
          const fresh: EngineTest[] = drafts
            .filter((d) => compiles(d.body))
            .map((d) => ({
              id: `t${state.nextTestNumber++}`,
              name: d.name,
              body: d.body,
              round,
              targets: d.targets,
              checks: d.checks.filter((id) => knownClauses().has(id)),
              state: "active" as const,
            }));
          state.tests.push(...fresh);
          emit({ type: "tests.generated", round, tests: fresh.map((t) => ({ id: t.id, name: t.name, kind: "unit" as const, code: t.body })) });
          break;
        }

        case "execute": {
          await executeSuite(round);
          break;
        }

        case "oracle": {
          await oracleStep(round);
          break;
        }

        case "measure": {
          const coverage: Coverage = lastRun?.coverage ?? state.history.at(-1) ?? { line: 0, branch: 0 };
          state.history.push(coverage);
          const intent = measureIntent(state);
          state.intentHistory.push(intent.pct);
          state.openClauses = intent.open;
          if (lastRun?.lineStatus) state.lineStatus = lastRun.lineStatus;
          const ls = state.lineStatus;
          emit({
            type: "coverage",
            round,
            coverage,
            uncoveredLines: ls?.missed ?? [],
            coveredLines: ls?.covered ?? [],
            partialLines: ls?.partial ?? [],
            intent,
          });
          break;
        }

        case "decide": {
          emit({
            type: "budget",
            calls: opts.writer.usage.calls,
            inputTokens: opts.writer.usage.inputTokens,
            outputTokens: opts.writer.usage.outputTokens,
            dailyCallsRemaining: opts.writer.dailyCallsRemaining(),
          });
          break;
        }
      }

      emit({ type: "step.finished", round, step, durationMs: Date.now() - started });
      state.next = nextStep(round, step);

      if (step === "decide") {
        const reason = decideStop(
          state.history.map((c, i) => ({ ...c, intent: state.intentHistory[i] ?? 100 })),
          {
          ...DEFAULT_STOP_RULES,
          requireIntent: useIntent,
          coverageTarget: opts.settings.coverageTarget,
          maxRounds: opts.settings.maxRounds,
          },
        );
        if (reason) {
          state.next = null;
          stop(reason);
          return;
        }
      }
      save();
    };
    await runGraph({ next: () => state.next?.step ?? null, run: runStep });
  } catch (e) {
    // Quota and budget are planned stops: the state still points at the step that was cut off,
    // so `resume` re-runs it (cached answers make the repeat free).
    if (e instanceof QuotaError) stop("quota", e.message);
    else if (e instanceof BudgetError) stop("budget", e.message);
    else {
      const message = e instanceof Error ? e.message : String(e);
      emit({ type: "run.failed", message, ...(state.next ? { step: state.next.step } : {}) });
      stop("error", message);
    }
  } finally {
    await opts.session.dispose();
  }
  return state;
}
