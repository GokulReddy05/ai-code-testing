import type { Coverage } from "@testingtool/core";
import { docker, uniqueName } from "./docker.ts";
import { lockedArgs, REPORT_IMAGE, WORKDIR } from "./policy.ts";
import { readFile, type Workspace } from "./workspace.ts";

export const NYC_TEMP = ".tt-nyc";
export const COVERAGE_DIR = ".tt-coverage";

export interface Count {
  covered: number;
  total: number;
  pct: number; // 0–100; 100 when there is nothing to cover
}

export interface FileCoverage {
  lines: Count;
  branches: Count;
  functions: Count;
}

/** Each line's state, for the editor gutter and for aiming the next round. */
export interface LineStatus {
  covered: number[]; // ran, and so did every branch starting on it
  partial: number[]; // ran, but at least one branch on it never did
  missed: number[]; //  never ran
}

export interface CoverageReport {
  total: FileCoverage;
  /** Per file, keyed by path relative to the project root, e.g. "lib/router/index.js". */
  files: Record<string, FileCoverage>;
  /** Per file, which lines are covered, partial or missed. */
  lineStatus: Record<string, LineStatus>;
}

/** The short form used in events and stop rules. */
export function toCoverage(f: FileCoverage): Coverage {
  return { line: f.lines.pct, branch: f.branches.pct };
}

/** Prefix that makes nyc collect coverage while the tests run (under the project's own Node). */
export function nycCollectPrefix(include: readonly string[] = []): string[] {
  return [
    "node_modules/.bin/nyc",
    "--silent",
    "--temp-dir",
    `${WORKDIR}/${NYC_TEMP}`,
    ...include.flatMap((p) => ["--include", p]),
  ];
}

/**
 * Turn the collected data into a summary. Runs under a modern Node image,
 * because nyc's reporter does not run on old Node (e.g. Node 8).
 * This step only reads data files; no project code runs.
 */
export async function buildCoverageReport(ws: Workspace): Promise<CoverageReport | null> {
  const name = uniqueName("tt-report");
  const r = await docker(
    lockedArgs({ volume: ws.volume, image: REPORT_IMAGE, name }, [
      "node_modules/.bin/nyc",
      "report",
      "--temp-dir",
      `${WORKDIR}/${NYC_TEMP}`,
      "--report-dir",
      `${WORKDIR}/${COVERAGE_DIR}`,
      "--reporter=json-summary",
      "--reporter=json",
    ]),
    { timeoutMs: 120_000, containerName: name },
  );
  if (r.exitCode !== 0) return null;
  const summary = await readFile(ws, `${COVERAGE_DIR}/coverage-summary.json`);
  if (summary === null) return null;
  const final = await readFile(ws, `${COVERAGE_DIR}/coverage-final.json`);
  return { ...parseCoverageSummary(summary), lineStatus: final === null ? {} : parseLineStatus(final) };
}

interface Loc {
  start: { line: number };
}
type RawFinal = Record<
  string,
  {
    statementMap: Record<string, Loc>;
    s: Record<string, number>;
    branchMap: Record<string, { loc?: Loc; locations?: Loc[] }>;
    b: Record<string, number[]>;
  }
>;

/** Turn nyc's coverage-final.json into covered / partial / missed lines per file. Exported for unit tests. */
export function parseLineStatus(json: string): Record<string, LineStatus> {
  const raw = JSON.parse(json) as RawFinal;
  const out: Record<string, LineStatus> = {};
  for (const [key, file] of Object.entries(raw)) {
    const ran = new Set<number>();
    const all = new Set<number>();
    for (const [id, loc] of Object.entries(file.statementMap)) {
      all.add(loc.start.line);
      if ((file.s[id] ?? 0) > 0) ran.add(loc.start.line);
    }
    const partial = new Set<number>();
    for (const [id, branch] of Object.entries(file.branchMap)) {
      (file.b[id] ?? []).forEach((hits, i) => {
        if (hits > 0) return;
        const line = branch.locations?.[i]?.start.line ?? branch.loc?.start.line;
        if (line !== undefined && ran.has(line)) partial.add(line);
      });
    }
    const sorted = (s: Iterable<number>) => [...s].sort((a, b) => a - b);
    out[key.replace(/\\/g, "/").replace(new RegExp(`^${WORKDIR}/`), "")] = {
      covered: sorted([...ran].filter((l) => !partial.has(l))),
      partial: sorted(partial),
      missed: sorted([...all].filter((l) => !ran.has(l))),
    };
  }
  return out;
}

interface RawCount {
  total: number;
  covered: number;
}
type RawSummary = Record<string, { lines: RawCount; branches: RawCount; functions: RawCount }>;

function count(c: RawCount): Count {
  const pct = c.total === 0 ? 100 : Math.round((c.covered / c.total) * 10_000) / 100;
  return { covered: c.covered, total: c.total, pct };
}

/** Parse nyc's coverage-summary.json. Exported for unit tests. */
export function parseCoverageSummary(json: string): Omit<CoverageReport, "lineStatus"> {
  const raw = JSON.parse(json) as RawSummary;
  const toFile = (e: RawSummary[string]): FileCoverage => ({
    lines: count(e.lines),
    branches: count(e.branches),
    functions: count(e.functions),
  });
  const total = raw["total"];
  if (!total) throw new Error("coverage summary has no total");
  const files: Record<string, FileCoverage> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (key === "total") continue;
    const rel = key.replace(/\\/g, "/").replace(new RegExp(`^${WORKDIR}/`), "");
    files[rel] = toFile(entry);
  }
  return { total: toFile(total), files };
}
