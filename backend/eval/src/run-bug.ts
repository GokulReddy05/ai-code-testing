/**
 * One bug, one configuration: run a tool on the buggy version, then label every test that failed
 * against the real fix, and write one result file (the paper's raw data).
 *
 * Configurations:
 *   langgraph  TestingTool: the LangGraph agents loop round after round; failing tests are repaired
 *              (at most 2 tries) and tests still failing after that are reported as possible bugs
 *   testpilot  the TestPilot baseline (Schäfer et al., TSE 2024): one pass, passing tests kept
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { RunEvent, StopReason } from "@testingtool/core";
import { DockerSession, projectContext, RunStore, runEngine, type EngineState, type TestSession } from "@testingtool/engine";
import { QuotaError, type Generator } from "@testingtool/generator";
import { labelVersions, versionsToLabel, type LabelledVersion, type TestVersion } from "./label.ts";
import { runTestPilot } from "./testpilot.ts";
import type { Subject } from "./subjects.ts";

export const CONFIGS = ["langgraph", "testpilot"] as const;
export type Config = (typeof CONFIGS)[number];

export interface TestRecord {
  testId: string;
  name: string;
  state: EngineState["tests"][number]["state"];
  repairs: number;
  dropReason: string | null;
}

export interface BugSummary {
  /** Some version of a generated test (as first written, or repaired) fails on buggy and passes on fixed. */
  revealed: boolean;
  /** A bug-revealing test was REPORTED as a possible bug (it stayed failing after the repairs). */
  detected: boolean;
  /** Possible-bug reports whose test does not reveal the real bug (flaky ones excluded). */
  falseAlarms: number;
  /** RQ3: bug-revealing tests that a repair turned into tests that pass on the buggy code. */
  hidden: number;
}

export interface BugResult {
  schema: 1;
  project: string;
  bug: number;
  config: Config;
  category: string | null;
  target: string;
  changedFiles: string[];
  image: string;
  runId: string;
  model: string;
  /** "finished": TestPilot's single pass ended before the budget. */
  stop: { reason: StopReason | "finished"; message?: string } | null;
  rounds: number;
  coverage: { line: number; branch: number } | null;
  intentCoverage: number | null;
  usage: { calls: number; cachedCalls: number; inputTokens: number; outputTokens: number };
  tests: TestRecord[];
  labelled: LabelledVersion[];
  labelProblem?: string;
  summary: BugSummary;
  finishedAt: string;
}

/** The per-bug numbers the paper's tables are built from. Pure, so it is unit-tested. */
export function summarize(tests: readonly TestRecord[], labelled: readonly LabelledVersion[]): BugSummary {
  const revealing = revealingTestIds(labelled);
  /** What a report shows the user: the test's latest version. */
  const last = new Map(labelled.map((v) => [v.testId, v]));
  const reported = tests.filter((t) => t.state === "possible-bug");
  const hidden = [...revealing].filter((id) => tests.find((x) => x.testId === id)?.state === "active" && last.get(id)?.truth === "passes-on-buggy");
  return {
    revealed: revealing.size > 0,
    detected: reported.some((t) => last.get(t.testId)?.truth === "code-bug"),
    falseAlarms: reported.filter((t) => last.get(t.testId)?.truth !== "code-bug" && last.get(t.testId)?.truth !== "flaky").length,
    hidden: hidden.length,
  };
}

/** Tests with ANY version, as first written or repaired, that fails on buggy and passes on fixed. */
export function revealingTestIds(labelled: readonly LabelledVersion[]): Set<string> {
  return new Set(labelled.filter((v) => v.truth === "code-bug").map((v) => v.testId));
}

export interface RunBugOptions {
  subject: Subject;
  config: Config;
  generator: Generator;
  runsDir: string;
  resultsDir: string;
  /** Continue this run (after a quota stop) instead of starting a new one. */
  runId: string;
  gitCommit?: string | null;
  onEvent?: (e: RunEvent) => void;
  /** Swappable for tests. */
  sessionFor?: (dir: string, targetFile: string, image: string) => TestSession;
}

export type RunBugOutcome = { status: "done"; result: BugResult; file: string } | { status: "paused"; reason: "quota"; runId: string };

export function resultFile(resultsDir: string, project: string, config: Config, bug: number): string {
  return path.join(resultsDir, project, config, `bug-${bug}.json`);
}

/** Label a finished run again (its first labelling crashed): no AI calls, the run itself is not touched. */
export async function relabelBug(opts: Pick<RunBugOptions, "subject" | "runsDir" | "resultsDir" | "sessionFor">): Promise<BugResult> {
  const { subject } = opts;
  const file = resultFile(opts.resultsDir, subject.project, "langgraph", subject.bug);
  const { labelProblem: _old, ...result } = JSON.parse(readFileSync(file, "utf8")) as BugResult;
  const store = new RunStore(opts.runsDir, result.runId);
  const labelling = await labelVersions(versionsToLabel(store.loadState(), store.readEvents()), {
    targetFile: result.target,
    project: projectContext(subject.buggyDir),
    session: (which) => {
      const dir = which === "buggy" ? subject.buggyDir : subject.fixedDir;
      return opts.sessionFor?.(dir, result.target, subject.nodeImage) ?? new DockerSession({ source: { kind: "dir", dir }, targetFile: result.target, image: subject.nodeImage, trust: "benchmark" });
    },
  });
  const next: BugResult = {
    ...result,
    labelled: labelling.versions,
    ...(labelling.problem ? { labelProblem: labelling.problem } : {}),
    summary: summarize(result.tests, labelling.versions),
  };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export async function runBug(opts: RunBugOptions): Promise<RunBugOutcome> {
  const { subject, config, generator } = opts;
  const target = subject.changedFiles[0]!;
  const project = projectContext(subject.buggyDir);
  const readmePath = ["README.md", "Readme.md", "readme.md"].map((f) => path.join(subject.buggyDir, f)).find(existsSync);
  const session = (dir: string) =>
    opts.sessionFor?.(dir, target, subject.nodeImage) ??
    new DockerSession({ source: { kind: "dir", dir }, targetFile: target, image: subject.nodeImage, trust: "benchmark" });

  const usageBefore = { ...generator.usage }; // the generator may be shared across bugs
  const usageNow = () => ({
    calls: generator.usage.calls - usageBefore.calls,
    cachedCalls: generator.usage.cachedCalls - usageBefore.cachedCalls,
    inputTokens: generator.usage.inputTokens - usageBefore.inputTokens,
    outputTokens: generator.usage.outputTokens - usageBefore.outputTokens,
  });
  const base = {
    schema: 1 as const,
    project: subject.project,
    bug: subject.bug,
    config,
    category: subject.category,
    target,
    changedFiles: subject.changedFiles,
    image: subject.nodeImage,
    runId: opts.runId,
    model: generator.model,
  };
  const write = (result: BugResult): RunBugOutcome => {
    const file = resultFile(opts.resultsDir, subject.project, config, subject.bug);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
    return { status: "done", result, file };
  };

  if (config === "testpilot") {
    // A single pass, no checkpoint: after a quota stop the re-run replays cached answers for free.
    const s = session(subject.buggyDir);
    let tp;
    try {
      await s.prepare();
      tp = await runTestPilot({ generator, session: s, targetFile: target, source: readFileSync(path.join(subject.buggyDir, target), "utf8"), projectDir: subject.buggyDir, project });
    } catch (e) {
      if (e instanceof QuotaError) return { status: "paused", reason: "quota", runId: opts.runId };
      throw e;
    } finally {
      await s.dispose();
    }
    const tests: TestRecord[] = tp.tests.map((t) => {
      const kept = t.outcome === "passed" || t.retry?.outcome === "passed";
      return { testId: t.id, name: `${t.fn} (${t.variant})`, state: kept ? "active" : "dropped", repairs: t.retry ? 1 : 0, dropReason: kept ? null : "discarded-failing" };
    });
    // Label every test that failed at first: as generated, and its RetryWithError version.
    const versions: TestVersion[] = tp.tests
      .filter((t) => t.outcome === "failed")
      .flatMap((t) => [
        { testId: t.id, name: t.fn, role: "original" as const, body: t.body },
        ...(t.retry ? [{ testId: t.id, name: t.fn, role: "repair-1" as const, body: t.retry.body }] : []),
      ]);
    const labelling = await labelVersions(versions, { targetFile: target, project, session: (which) => session(which === "buggy" ? subject.buggyDir : subject.fixedDir) });
    const cov = tp.finalRun?.coverage ?? null;
    return write({
      ...base,
      stop: { reason: tp.budgetUsed ? "budget" : "finished" },
      rounds: 1,
      coverage: cov,
      intentCoverage: null,
      usage: usageNow(),
      tests,
      labelled: labelling.versions,
      ...(labelling.problem ? { labelProblem: labelling.problem } : {}),
      summary: summarize(tests, labelling.versions),
      finishedAt: new Date().toISOString(),
    });
  }

  const store = new RunStore(opts.runsDir, opts.runId);
  const resume = RunStore.exists(opts.runsDir, opts.runId) ? store.loadState() : undefined;
  const final = await runEngine(
    {
      runId: opts.runId,
      input: { kind: "git", url: `bugsjs:${subject.project}`, ref: `Bug-${subject.bug}`, filePath: target },
      source: readFileSync(path.join(subject.buggyDir, target), "utf8"),
      targetFile: target,
      ...(readmePath ? { readme: readFileSync(readmePath, "utf8") } : {}),
      project,
      settings: { coverageTarget: 90, maxRounds: 6, testKinds: ["unit"], intentCoverage: true },
      writer: generator,
      session: session(subject.buggyDir),
      store,
      ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
      manifestExtras: { bugsjs: { project: subject.project, bug: subject.bug, config, category: subject.category }, image: subject.nodeImage, trust: "benchmark", gitCommit: opts.gitCommit ?? null },
    },
    resume,
  );
  if (final.stop?.reason === "quota") return { status: "paused", reason: "quota", runId: opts.runId };

  const events = store.readEvents();
  const labelling = await labelVersions(versionsToLabel(final, events), {
    targetFile: target,
    project,
    session: (which) => session(which === "buggy" ? subject.buggyDir : subject.fixedDir),
  });

  const tests: TestRecord[] = final.tests.map((t) => ({
    testId: t.id,
    name: t.name,
    state: t.state,
    repairs: t.repairs ?? 0,
    dropReason: t.dropReason ?? null,
  }));
  return write({
    ...base,
    stop: final.stop,
    rounds: final.history.length,
    coverage: final.history.at(-1) ?? null,
    intentCoverage: final.intentHistory.at(-1) ?? null,
    usage: usageNow(),
    tests,
    labelled: labelling.versions,
    ...(labelling.problem ? { labelProblem: labelling.problem } : {}),
    summary: summarize(tests, labelling.versions),
    finishedAt: new Date().toISOString(),
  });
}
