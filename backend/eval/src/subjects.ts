/**
 * BugsJS subjects: the buggy and fixed versions of one bug, ready to test.
 *
 * Tags in each BugsJS project repo (checked on Express with git diff):
 *   Bug-N       the buggy version            ← the tool tests this
 *   Bug-N-test  buggy + the fix's new tests
 *   Bug-N-fix   the fixed source, no new tests ← used for labelling
 *   Bug-N-full  fixed source + new tests
 *
 * Both versions are exported with `git archive` (files only: nothing from the project runs on
 * the host) and the project's own tests are DELETED. Otherwise the existing suite would leave
 * nothing to generate, and the bug-revealing test would be handed to the tool.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

export interface Subject {
  project: string;
  bug: number;
  buggyDir: string;
  fixedDir: string;
  /** Source files the fix changed (tests excluded). The first one is the target. */
  changedFiles: string[];
  /** BugsJS metadata. */
  nodeImage: string;
  category: string | null;
}

/** Folders that hold a project's own tests (removed from both versions). */
const TEST_DIRS = ["test", "tests", "spec", "__tests__"];

function git(repo: string, args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

export function changedSourceFiles(repo: string, bug: number): string[] {
  return git(repo, ["diff", "--name-only", `Bug-${bug}`, `Bug-${bug}-fix`])
    .split("\n")
    .map((f) => f.trim())
    .filter((f) => /\.(c|m)?[jt]s$/.test(f) && !TEST_DIRS.some((d) => f.startsWith(`${d}/`)));
}

/** Export one tag's files into `dir`, without the project's tests. Reuses `dir` if it is already there. */
function exportTag(repo: string, tag: string, dir: string): void {
  if (existsSync(path.join(dir, "package.json"))) return;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tar = `${dir}.tar`;
  git(repo, ["archive", "--format=tar", "-o", tar, tag]);
  try {
    // Relative path from inside `dir`: GNU tar reads "C:" in a Windows path as a remote host.
    execFileSync("tar", ["-xf", path.join("..", path.basename(tar))], { cwd: dir });
  } finally {
    rmSync(tar, { force: true });
  }
  for (const d of TEST_DIRS) rmSync(path.join(dir, d), { recursive: true, force: true });
}

export interface BugMeta {
  id: number;
  /** Docker image, e.g. "node:8". */
  nodeImage: string;
  category: string | null;
}

/**
 * Read BugsJS's CSVs (Projects/<Project>/<Project>_bugs.csv and _commands.csv, ';'-separated).
 * Express leaves the Node version empty; Node 8 is what its tests pass under (trial, 2026-12-12).
 */
export function readBugMeta(datasetDir: string, project: string, defaultImage = "node:8"): Map<number, BugMeta> {
  const projects = path.join(datasetDir, "Projects");
  const folder = readdirSync(projects).find((d) => d.toLowerCase() === project.toLowerCase());
  if (!folder) throw new Error(`BugsJS has no project "${project}" in ${projects}`);
  const csv = (kind: string) => {
    const file = readdirSync(path.join(projects, folder)).find((f) => f.toLowerCase() === `${project.toLowerCase()}_${kind}.csv`);
    if (!file) return [];
    const [header, ...rows] = readFileSync(path.join(projects, folder, file), "utf8").split(/\r?\n/).filter(Boolean);
    const cols = header!.split(";");
    return rows.map((r) => Object.fromEntries(r.split(";").map((v, i) => [cols[i], v.trim()])) as Record<string, string>);
  };
  const meta = new Map<number, BugMeta>();
  const commands = new Map(csv("commands").map((r) => [Number(r["ID"]), r]));
  for (const r of csv("bugs")) {
    const id = Number(r["ID"]);
    const node = commands.get(id)?.["Node version"];
    meta.set(id, { id, nodeImage: node ? `node:${node}` : defaultImage, category: r["Bug category"] || null });
  }
  return meta;
}

/** Prepare (or reuse) the buggy and fixed versions of one bug under `subjectsDir`. */
export function prepareSubject(opts: { repo: string; project: string; bug: number; subjectsDir: string; meta?: BugMeta }): Subject {
  const base = path.join(opts.subjectsDir, `${opts.project}-bug${opts.bug}`);
  const buggyDir = `${base}-buggy`;
  const fixedDir = `${base}-fixed`;
  exportTag(opts.repo, `Bug-${opts.bug}`, buggyDir);
  exportTag(opts.repo, `Bug-${opts.bug}-fix`, fixedDir);
  const changedFiles = changedSourceFiles(opts.repo, opts.bug);
  if (changedFiles.length === 0) throw new Error(`Bug ${opts.bug}: the fix changed no source file`);
  return {
    project: opts.project,
    bug: opts.bug,
    buggyDir,
    fixedDir,
    changedFiles,
    nodeImage: opts.meta?.nodeImage ?? "node:8",
    category: opts.meta?.category ?? null,
  };
}

/** "1-5" or "1,3,7" or "1-3,9" → sorted bug numbers. */
export function parseBugList(spec: string): number[] {
  const out = new Set<number>();
  for (const part of spec.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new Error(`Bad --bugs value "${part}" (use e.g. 1-5 or 1,3,7)`);
    const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}
