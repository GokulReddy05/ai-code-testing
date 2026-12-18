/**
 * The run manager: checks a start request, starts the engine in the background, and keeps every
 * event of the run so a page that subscribes late (or reloads) still gets the whole run.
 *
 * The engine itself is passed in (`launch`), so tests use a fake one: no Docker, no Gemini.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { isRunEvent, type RunEvent, type RunInput, type RunSettings } from "@testingtool/core";

export interface StartRunRequest {
  input: RunInput;
  /** The pasted code (only for input.kind === "paste"). */
  code?: string;
  settings: RunSettings;
}

/** Starts the engine for a checked request; calls `emit` for every event; resolves when the run ends. */
export type Launcher = (runId: string, req: StartRunRequest, emit: (e: RunEvent) => void) => Promise<void>;

export class BadRequest extends Error {}
export class Busy extends Error {}

const MAX_CODE = 200_000; // characters
const FILE_NAME = /^[\w.-]+\.(js|cjs|mjs|jsx|ts|tsx)$/;
const GIT_URL = /^https:\/\/[\w.-]+(:\d+)?\/[\w.~/-]+?(\.git)?\/?$/;
const SAFE_PATH = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[\w./@-]+\.(js|cjs|mjs|jsx|ts|tsx)$/;
const SAFE_REF = /^[\w./-]{1,100}$/;

/** Checks the request and returns a clean copy, or throws BadRequest with a message for the user. */
export function checkRequest(body: unknown): StartRunRequest {
  const b = (body ?? {}) as Partial<StartRunRequest>;
  const input = b.input as Partial<RunInput> | undefined;
  let clean: RunInput;
  let code: string | undefined;
  if (input?.kind === "paste") {
    const fileName = String((input as { fileName?: unknown }).fileName ?? "").trim();
    if (!FILE_NAME.test(fileName)) throw new BadRequest("The file name must look like name.js or name.ts (letters, digits, . _ -).");
    if (typeof b.code !== "string" || b.code.trim() === "") throw new BadRequest("Paste some code to test.");
    if (b.code.length > MAX_CODE) throw new BadRequest(`The code is too long (max ${MAX_CODE} characters).`);
    clean = { kind: "paste", fileName };
    code = b.code;
  } else if (input?.kind === "git") {
    const g = input as { url?: unknown; filePath?: unknown; ref?: unknown };
    const url = String(g.url ?? "").trim();
    const filePath = String(g.filePath ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
    const ref = g.ref === undefined || g.ref === "" ? undefined : String(g.ref).trim();
    if (!GIT_URL.test(url)) throw new BadRequest("Give an https:// Git URL, e.g. https://github.com/user/repo.");
    if (!SAFE_PATH.test(filePath)) throw new BadRequest("Give the path of a .js or .ts file inside the repository, e.g. lib/index.js.");
    if (ref !== undefined && (!SAFE_REF.test(ref) || ref.startsWith("-"))) throw new BadRequest("The branch or tag name is not valid.");
    clean = { kind: "git", url, filePath, ...(ref ? { ref } : {}) };
  } else {
    throw new BadRequest('input.kind must be "paste" or "git".');
  }

  const s = (b.settings ?? {}) as Partial<RunSettings>;
  const num = (v: unknown, def: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
  };
  const kinds = Array.isArray(s.testKinds) ? s.testKinds.filter((k) => k === "unit" || k === "api") : [];
  const settings: RunSettings = {
    coverageTarget: num(s.coverageTarget, 90, 1, 100),
    maxRounds: num(s.maxRounds, 6, 1, 6),
    testKinds: kinds.length > 0 ? kinds : ["unit", "api"],
    intentCoverage: s.intentCoverage !== false,
  };
  return { input: clean, ...(code !== undefined ? { code } : {}), settings };
}

/** One row of the "Recent runs" list. */
export interface RunSummary {
  runId: string;
  fileName: string;
  startedAt: string;
  state: "running" | "finished" | "failed";
  /** Distinct tests reported as possible bugs (still failing after 2 repairs). */
  bugs: number;
  coverage: { line: number; branch: number } | null;
  /** Tests that actually ran (passed or failed) at least once; 0 means nothing was tested. */
  tested: number;
}

export function summarize(runId: string, events: readonly RunEvent[], running: boolean): RunSummary | null {
  const started = events.find((e) => e.type === "run.started");
  if (!started || started.type !== "run.started") return null;
  const possibleBugs = new Set<string>();
  const ran = new Set<string>();
  let coverage: RunSummary["coverage"] = null;
  let state: RunSummary["state"] = running ? "running" : "finished";
  for (const e of events) {
    if (e.type === "repair" && e.outcome === "possible-bug") possibleBugs.add(e.testId);
    if (e.type === "tests.executed") for (const r of e.results) if (r.outcome === "passed" || r.outcome === "failed") ran.add(r.testId);
    if (e.type === "coverage") coverage = { line: e.coverage.line, branch: e.coverage.branch };
    if (e.type === "run.failed") state = "failed";
    if (e.type === "run.stopped") state = "finished";
  }
  // A saved run with neither end event was interrupted (server stopped): not running any more.
  if (!running && !events.some((e) => e.type === "run.stopped" || e.type === "run.failed")) state = "failed";
  return {
    runId,
    fileName: started.input.kind === "paste" ? started.input.fileName : started.input.filePath,
    startedAt: started.at,
    state,
    bugs: possibleBugs.size,
    coverage,
    tested: ran.size,
  };
}

interface Run {
  events: RunEvent[];
  listeners: Set<(e: RunEvent) => void>;
  done: boolean;
}

export function newRunId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `run-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${randomBytes(2).toString("hex")}`;
}

export class RunManager {
  private readonly runs = new Map<string, Run>();

  constructor(
    private readonly launch: Launcher,
    /** Where runs are saved (runs/<id>/events.jsonl), to replay runs from before a restart. */
    private readonly runsDir: string,
  ) {}

  /** One run at a time: Docker and the Gemini quota are shared. */
  get active(): string | null {
    for (const [id, r] of this.runs) if (!r.done) return id;
    return null;
  }

  start(req: StartRunRequest): string {
    if (this.active) throw new Busy(`Run ${this.active} is still going; wait for it to finish.`);
    const runId = newRunId();
    const run: Run = { events: [], listeners: new Set(), done: false };
    this.runs.set(runId, run);
    const emit = (e: RunEvent) => {
      run.events.push(e);
      if (e.type === "run.stopped" || e.type === "run.failed") run.done = true;
      for (const l of run.listeners) l(e);
    };
    this.launch(runId, req, emit)
      .catch((err: unknown) => {
        if (run.done) return;
        emit({
          type: "run.failed",
          runId,
          seq: (run.events.at(-1)?.seq ?? 0) + 1,
          at: new Date().toISOString(),
          message: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        run.done = true;
      });
    return runId;
  }

  /** The code under test, saved by the launcher as runs/<id>/source.json. */
  source(runId: string): { fileName: string; code: string } | undefined {
    if (!/^[\w-]+$/.test(runId)) return undefined;
    const file = path.join(this.runsDir, runId, "source.json");
    if (!existsSync(file)) return undefined;
    const s = JSON.parse(readFileSync(file, "utf8")) as { fileName?: unknown; code?: unknown };
    return typeof s.fileName === "string" && typeof s.code === "string" ? { fileName: s.fileName, code: s.code } : undefined;
  }

  has(runId: string): boolean {
    return this.runs.has(runId) || this.fromDisk(runId) !== undefined;
  }

  /** The most recent UI runs (ids starting with "run-"), newest first. Evaluation runs are left out. */
  list(limit = 20): RunSummary[] {
    const ids = new Set<string>(this.runs.keys());
    if (existsSync(this.runsDir)) for (const d of readdirSync(this.runsDir)) if (d.startsWith("run-")) ids.add(d);
    return [...ids]
      .filter((id) => id.startsWith("run-"))
      .sort()
      .reverse()
      .slice(0, limit)
      .flatMap((id) => {
        const run = this.runs.get(id) ?? this.fromDisk(id);
        const s = run ? summarize(id, run.events, !run.done) : null;
        return s ? [s] : [];
      });
  }

  /** Sends every event so far, then the new ones. Returns undefined for an unknown run, else a stop function. */
  subscribe(runId: string, onEvent: (e: RunEvent) => void): (() => void) | undefined {
    const live = this.runs.get(runId);
    if (live) {
      for (const e of live.events) onEvent(e);
      if (live.done) return () => {};
      live.listeners.add(onEvent);
      return () => live.listeners.delete(onEvent);
    }
    const run = this.fromDisk(runId);
    if (!run) return undefined;
    for (const e of run.events) onEvent(e);
    if (run.done) return () => {};
    // Another process (the terminal CLI) is still writing this run: follow its file.
    let sent = run.events.length;
    const timer = setInterval(() => {
      const now = this.fromDisk(runId);
      if (!now) return;
      for (const e of now.events.slice(sent)) onEvent(e);
      sent = now.events.length;
      if (now.done) clearInterval(timer);
    }, this.followMs);
    return () => clearInterval(timer);
  }

  /** How often a run written by another process is re-read (ms). */
  followMs = 1000;

  /**
   * A run saved on disk. A finished run never changes, so it is kept in memory; one still being
   * written (by the terminal CLI, its file changed in the last 2 minutes) is re-read every time.
   */
  private fromDisk(runId: string): Run | undefined {
    if (!/^[\w-]+$/.test(runId)) return undefined;
    const file = path.join(this.runsDir, runId, "events.jsonl");
    if (!existsSync(file)) return undefined;
    const events = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as unknown)
      .filter(isRunEvent);
    const ended = events.some((e) => e.type === "run.stopped" || e.type === "run.failed");
    const beingWritten = !ended && Date.now() - statSync(file).mtimeMs < 120_000;
    const run: Run = { events, listeners: new Set(), done: !beingWritten };
    if (ended) this.runs.set(runId, run);
    return run;
  }
}
