/**
 * One bug, one configuration: run TestingTool on the buggy version, then label every verdict
 * against the real fix, and write one result file (the paper's raw data).
 *
 * Configurations:
 *   full       the whole tool: intent coverage + the intent-aware oracle
 *   no-oracle  every failing test is repaired (RQ3 baseline: how many real bugs get "repaired away")
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { RunEvent, StopReason, VerdictKind, Vote } from "@testingtool/core";
import { DockerSession, projectContext, RunStore, runEngine, type EngineState, type TestSession } from "@testingtool/engine";
import type { Generator } from "@testingtool/generator";
import { Oracle } from "@testingtool/oracle";
import { labelVersions, versionsToLabel, type LabelledVersion } from "./label.ts";
import type { Subject } from "./subjects.ts";

export const CONFIGS = ["full", "no-oracle"] as const;
export type Config = (typeof CONFIGS)[number];

export interface TestRecord {
  testId: string;
  name: string;
  state: EngineState["tests"][number]["state"];
  verdict: VerdictKind | null;
  votes: Vote[] | null;
  confidence: number | null;
  repairs: number;
  dropReason: string | null;
}

export interface BugSummary {
  /** Some generated test (as first written) fails on buggy and passes on fixed. */
  revealed: boolean;
  /** RQ2: a bug-revealing test was REPORTED as a code bug. */
  detected: boolean;
  /** Code-bug reports whose test does not reveal the real bug (flaky ones excluded). */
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
  stop: { reason: StopReason; message?: string } | null;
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
  const original = new Map(labelled.filter((v) => v.role === "original").map((v) => [v.testId, v]));
  const revealing = new Set([...original.values()].filter((v) => v.truth === "code-bug").map((v) => v.testId));
  const reported = tests.filter((t) => t.verdict === "code-bug");
  const hidden = [...revealing].filter((id) => {
    const t = tests.find((x) => x.testId === id);
    const last = labelled.filter((v) => v.testId === id).at(-1);
    return t?.state === "active" && last !== undefined && last.role !== "original" && last.truth === "passes-on-buggy";
  });
  return {
    revealed: revealing.size > 0,
    detected: reported.some((t) => revealing.has(t.testId)),
    falseAlarms: reported.filter((t) => !revealing.has(t.testId) && original.get(t.testId)?.truth !== "flaky").length,
    hidden: hidden.length,
  };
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

export async function runBug(opts: RunBugOptions): Promise<RunBugOutcome> {
  const { subject, config, generator } = opts;
  const target = subject.changedFiles[0]!;
  const project = projectContext(subject.buggyDir);
  const readmePath = ["README.md", "Readme.md", "readme.md"].map((f) => path.join(subject.buggyDir, f)).find(existsSync);
  const session = (dir: string) =>
    opts.sessionFor?.(dir, target, subject.nodeImage) ??
    new DockerSession({ source: { kind: "dir", dir }, targetFile: target, image: subject.nodeImage, trust: "benchmark" });

  const usageBefore = { ...generator.usage }; // the generator may be shared across bugs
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
      settings: { coverageTarget: 90, maxRounds: 6, testKinds: ["unit"], intentCoverage: true, oracle: config !== "no-oracle" },
      writer: generator,
      ...(config === "no-oracle" ? {} : { judge: new Oracle(generator) }),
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
    verdict: t.verdict ?? null,
    votes: t.judgement?.votes ?? null,
    confidence: t.judgement?.confidence ?? null,
    repairs: t.repairs ?? 0,
    dropReason: t.dropReason ?? null,
  }));
  const result: BugResult = {
    schema: 1,
    project: subject.project,
    bug: subject.bug,
    config,
    category: subject.category,
    target,
    changedFiles: subject.changedFiles,
    image: subject.nodeImage,
    runId: opts.runId,
    model: generator.model,
    stop: final.stop,
    rounds: final.history.length,
    coverage: final.history.at(-1) ?? null,
    intentCoverage: final.intentHistory.at(-1) ?? null,
    usage: {
      calls: generator.usage.calls - usageBefore.calls,
      cachedCalls: generator.usage.cachedCalls - usageBefore.cachedCalls,
      inputTokens: generator.usage.inputTokens - usageBefore.inputTokens,
      outputTokens: generator.usage.outputTokens - usageBefore.outputTokens,
    },
    tests,
    labelled: labelling.versions,
    ...(labelling.problem ? { labelProblem: labelling.problem } : {}),
    summary: summarize(tests, labelling.versions),
    finishedAt: new Date().toISOString(),
  };
  const file = resultFile(opts.resultsDir, subject.project, config, subject.bug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return { status: "done", result, file };
}
