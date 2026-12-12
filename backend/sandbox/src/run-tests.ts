import { buildCoverageReport, COVERAGE_DIR, NYC_TEMP, nycCollectPrefix, type CoverageReport } from "./coverage.ts";
import { docker, tail, uniqueName, type DockerResult } from "./docker.ts";
import { lockedArgs, shJoin, WORKDIR, type Limits } from "./policy.ts";
import { readFile, type Workspace } from "./workspace.ts";

const RESULT_FILE = ".tt-result.json";
const STDERR_FILE = ".tt-stderr.txt";

export interface SandboxRunOptions {
  timeoutMs?: number;
  limits?: Limits;
}

/** Run any command fully locked: no network, read-only system, non-root, limits, no secrets. */
export async function runInSandbox(ws: Workspace, command: string[], opts: SandboxRunOptions = {}): Promise<DockerResult> {
  const name = uniqueName("tt-run");
  const spec = { volume: ws.volume, image: ws.image, name, ...(opts.limits ? { limits: opts.limits } : {}) };
  return docker(lockedArgs(spec, command), { timeoutMs: opts.timeoutMs ?? 300_000, containerName: name });
}

export interface TestCaseResult {
  fullTitle: string;
  title: string;
  outcome: "passed" | "failed" | "pending";
  durationMs: number;
  message?: string;
}

export interface TestRun {
  /** False if the runner crashed before writing its report (syntax error, timeout, out of memory…). */
  reportFound: boolean;
  timedOut: boolean;
  exitCode: number | null;
  durationMs: number;
  stats: { tests: number; passes: number; failures: number; pending: number };
  cases: TestCaseResult[];
  stderrTail: string;
  coverage: CoverageReport | null;
}

export interface MochaRunOptions extends SandboxRunOptions {
  /** Mocha arguments without a reporter, e.g. ["--require", "test/support/env", "test/"]. */
  mochaArgs: string[];
  /** Measure coverage with nyc (it must have been installed as a tool). Optional file globs to measure. */
  coverage?: { include?: string[] };
}

/** Drop any reporter flags: we always use the JSON reporter. */
export function stripReporterArgs(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--reporter" || a === "-R") {
      i++; // skip its value too
      continue;
    }
    if (a.startsWith("--reporter=")) continue;
    out.push(a);
  }
  return out;
}

/**
 * Run Mocha tests offline and return per-test results (and coverage if asked).
 * The JSON report goes to a FILE inside the container: old Mocha exits before
 * a pipe is drained, which cut stdout off at 64 KB in the BugsJS trial.
 */
export async function runMocha(ws: Workspace, opts: MochaRunOptions): Promise<TestRun> {
  const timeoutMs = opts.timeoutMs ?? 300_000;
  const innerSeconds = Math.max(1, Math.floor(timeoutMs / 1000) - 5); // inner limit fires first
  const mocha = [
    ...(opts.coverage ? nycCollectPrefix(opts.coverage.include) : []),
    "node_modules/.bin/_mocha",
    ...stripReporterArgs(opts.mochaArgs),
    "--reporter",
    "json",
  ];
  const script = [
    `rm -rf ${WORKDIR}/${RESULT_FILE} ${WORKDIR}/${STDERR_FILE} ${WORKDIR}/${NYC_TEMP} ${WORKDIR}/${COVERAGE_DIR}`,
    `timeout -s KILL ${innerSeconds} ${shJoin(mocha)} > ${WORKDIR}/${RESULT_FILE} 2> ${WORKDIR}/${STDERR_FILE}`,
  ].join("; ");

  const r = await runInSandbox(ws, ["sh", "-c", script], { ...opts, timeoutMs });
  const report = await readFile(ws, RESULT_FILE);
  const stderr = (await readFile(ws, STDERR_FILE)) ?? r.stderr;
  const parsed = report === null ? null : parseMochaJson(report);
  const coverage = opts.coverage && parsed ? await buildCoverageReport(ws) : null;

  return {
    reportFound: parsed !== null,
    timedOut: r.timedOut || r.exitCode === 137,
    exitCode: r.exitCode,
    durationMs: r.durationMs,
    stats: parsed?.stats ?? { tests: 0, passes: 0, failures: 0, pending: 0 },
    cases: parsed?.cases ?? [],
    stderrTail: tail(stderr),
    coverage,
  };
}

interface MochaTest {
  title: string;
  fullTitle: string;
  duration?: number;
  err?: { message?: string };
}
interface MochaJson {
  stats: { tests: number; passes: number; failures: number; pending: number };
  passes?: MochaTest[];
  failures?: MochaTest[];
  pending?: MochaTest[];
}

/** Parse Mocha's JSON reporter output. Returns null if it is missing or cut off. Exported for unit tests. */
export function parseMochaJson(text: string): { stats: TestRun["stats"]; cases: TestCaseResult[] } | null {
  // Some old setups print lines before the JSON; start at the first "{".
  const start = text.indexOf("{");
  if (start < 0) return null;
  let raw: MochaJson;
  try {
    raw = JSON.parse(text.slice(start)) as MochaJson;
  } catch {
    return null;
  }
  const toCase = (t: MochaTest, outcome: TestCaseResult["outcome"]): TestCaseResult => {
    const c: TestCaseResult = { fullTitle: t.fullTitle, title: t.title, outcome, durationMs: t.duration ?? 0 };
    if (outcome === "failed" && t.err?.message) c.message = t.err.message;
    return c;
  };
  return {
    stats: {
      tests: raw.stats.tests,
      passes: raw.stats.passes,
      failures: raw.stats.failures,
      pending: raw.stats.pending,
    },
    cases: [
      ...(raw.passes ?? []).map((t) => toCase(t, "passed")),
      ...(raw.failures ?? []).map((t) => toCase(t, "failed")),
      ...(raw.pending ?? []).map((t) => toCase(t, "pending")),
    ],
  };
}
