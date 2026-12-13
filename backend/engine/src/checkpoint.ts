/**
 * Everything about a run, written to runs/<id>/ after every step:
 * - checkpoint.json: the full state; `--resume <id>` continues from the saved step
 * - events.jsonl:    every event, in order (the UI can replay it; the evaluation reads it)
 * - manifest.json:   model, settings, prompt fingerprints, image, our git commit (for the paper)
 * This folder IS the experiment log.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Coverage, IntentClause, RunEvent, RunInput, RunSettings, StepName, StopReason, Unit, VerdictKind } from "@testingtool/core";
import type { Judgement } from "@testingtool/oracle";
import type { LineStatus } from "@testingtool/sandbox";

export interface EngineTest {
  id: string;
  name: string;
  body: string;
  round: number;
  targets: string[];
  /** Promise ids this test claims to check (only known ids are kept). */
  checks: string[];
  /** Target-file lines this test ran in its latest run (used to verify its claims). */
  lastLines?: number[];
  /**
   * active    = in the suite
   * reported  = judged a CODE bug: kept in the suite as the bug report, never repaired
   * set-aside = judged unsure: no longer run, but listed
   * dropped   = removed (it would not load, or 2 repairs did not fix it)
   */
  state: "active" | "reported" | "set-aside" | "dropped";
  dropReason?: "did-not-load" | "repair-failed";
  lastOutcome?: "passed" | "failed" | "error";
  /** How it failed in its latest run (input to the oracle and the repair prompt). */
  lastFailure?: { message: string; expected?: string; actual?: string };
  /** The oracle's verdict, once judged. A test is judged once; a repaired test keeps its verdict. */
  verdict?: VerdictKind;
  /** The full judgement, kept for the paper's analysis (prediction and every voter's reason). */
  judgement?: Judgement;
  /** Repairs tried so far (at most 2). */
  repairs?: number;
}

export interface EngineState {
  version: 1;
  runId: string;
  input: RunInput;
  settings: RunSettings;
  targetFile: string;
  /** Where the loop is: the step to run NEXT. */
  next: { round: number; step: StepName } | null;
  units: Unit[];
  /** The checklist of documented promises (from the analyzer). */
  clauses: IntentClause[];
  tests: EngineTest[];
  /** Coverage after each finished round. */
  history: Coverage[];
  /** Intent coverage (percent) after each finished round, aligned with `history`. */
  intentHistory: number[];
  /** Promise ids still unchecked after the latest round. */
  openClauses: string[];
  lineStatus: LineStatus | null;
  stop: { reason: StopReason; message?: string } | null;
  seq: number;
  nextTestNumber: number;
}

export class RunStore {
  readonly dir: string;
  constructor(root: string, runId: string) {
    this.dir = path.join(root, runId);
    mkdirSync(this.dir, { recursive: true });
  }

  static exists(root: string, runId: string): boolean {
    return existsSync(path.join(root, runId, "checkpoint.json"));
  }

  saveState(state: EngineState): void {
    const file = path.join(this.dir, "checkpoint.json");
    writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
    renameWithRetry(`${file}.tmp`, file); // never leave half a checkpoint
  }

  loadState(): EngineState {
    return JSON.parse(readFileSync(path.join(this.dir, "checkpoint.json"), "utf8")) as EngineState;
  }

  appendEvent(e: RunEvent): void {
    appendFileSync(path.join(this.dir, "events.jsonl"), `${JSON.stringify(e)}\n`);
  }

  readEvents(): RunEvent[] {
    const file = path.join(this.dir, "events.jsonl");
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as RunEvent);
  }

  saveManifest(manifest: unknown): void {
    writeFileSync(path.join(this.dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  }
}

/**
 * On Windows, OneDrive sync or antivirus can hold a file open for a moment, so a rename fails
 * with EPERM/EBUSY/EACCES. Retry briefly instead of failing the run.
 */
function renameWithRetry(from: string, to: string, tries = 10): void {
  for (let i = 1; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= tries || !(code === "EPERM" || code === "EBUSY" || code === "EACCES")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * i); // synchronous wait
    }
  }
}
