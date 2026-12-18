import { buildCoverageReport, COVERAGE_DIR, NYC_TEMP, nycCollectPrefix, type CoverageReport } from "./coverage.ts";
import { docker, tail, uniqueName, type DockerResult } from "./docker.ts";
import { parsePerTestLines, PER_TEST_HOOK_PATH, PER_TEST_HOOK_SOURCE, PER_TEST_RESULT } from "./per-test-hook.ts";
import { lockedArgs, shJoin, WORKDIR, type Limits } from "./policy.ts";
import { readFile, writeFiles, type Workspace } from "./workspace.ts";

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
  stack?: string;
  /** For assertion failures: expected vs. actual, as text. */
  assertion?: { expected: string; actual: string };
  /** Lines this test ran, per file (only when coverage was measured). */
  linesByFile?: Record<string, number[]>;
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
  if (opts.coverage) await writeFiles(ws, { [PER_TEST_HOOK_PATH]: PER_TEST_HOOK_SOURCE });
  const mocha = [
    ...(opts.coverage ? nycCollectPrefix(opts.coverage.include) : []),
    "node_modules/.bin/_mocha",
    ...(opts.coverage ? ["--require", `./${PER_TEST_HOOK_PATH}`] : []),
    ...stripReporterArgs(opts.mochaArgs),
    "--reporter",
    "json",
  ];
  const script = [
    `rm -rf ${WORKDIR}/${RESULT_FILE} ${WORKDIR}/${STDERR_FILE} ${WORKDIR}/${NYC_TEMP} ${WORKDIR}/${COVERAGE_DIR} ${WORKDIR}/${PER_TEST_RESULT}`,
    `timeout -s KILL ${innerSeconds} ${shJoin(mocha)} > ${WORKDIR}/${RESULT_FILE} 2> ${WORKDIR}/${STDERR_FILE}`,
  ].join("; ");

  const r = await runInSandbox(ws, ["sh", "-c", script], { ...opts, timeoutMs });
  const report = await readFile(ws, RESULT_FILE);
  const stderr = (await readFile(ws, STDERR_FILE)) ?? r.stderr;
  const parsed = report === null ? null : parseMochaJson(report);
  const coverage = opts.coverage && parsed ? await buildCoverageReport(ws) : null;

  if (opts.coverage && parsed) {
    const perTest = parsePerTestLines((await readFile(ws, PER_TEST_RESULT)) ?? "{}");
    for (const c of parsed.cases) {
      const lines = perTest[c.fullTitle];
      if (lines) c.linesByFile = lines;
    }
  }

  return {
    reportFound: parsed !== null,
    timedOut: r.timedOut || r.exitCode === 137,
    exitCode: r.exitCode,
    durationMs: r.durationMs,
    stats: parsed?.stats ?? { tests: 0, passes: 0, failures: 0, pending: 0 },
    cases: parsed?.cases ?? [],
    stderrTail: withErrorLine(stderr),
    coverage,
  };
}

interface MochaTest {
  title: string;
  fullTitle: string;
  duration?: number;
  err?: { message?: string; stack?: string; expected?: unknown; actual?: unknown };
}

/** Show an assertion value the way a developer would write it. */
function showValue(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === undefined) return "undefined";
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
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
    if (outcome === "failed" && t.err) {
      if (t.err.message) c.message = t.err.message;
      if (t.err.stack) c.stack = t.err.stack;
      if ("expected" in t.err && "actual" in t.err) c.assertion = { expected: showValue(t.err.expected), actual: showValue(t.err.actual) };
    }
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

/**
 * The end of stderr, plus the first line that names an error when it falls outside that end:
 * a load failure's long stack would otherwise hide what went wrong.
 */
export function withErrorLine(stderr: string): string {
  const end = tail(stderr);
  const line = stderr.split(/\r?\n/).find((l) => /\b\w*(Error|Exception)\b[^\n]*:/.test(l) && !/^\s*at\s/.test(l));
  return line && !end.includes(line.trim()) ? `${line.trim()}\n${end}` : end;
}
