/**
 * The engine's view of the sandbox: one Docker workspace per run. Dependencies are installed
 * once; each round only rewrites the generated test file and runs it.
 * The engine depends on the TestSession interface, so its tests use a fake (no Docker).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Coverage } from "@testingtool/core";
import {
  createWorkspace,
  disposeWorkspace,
  install,
  runMocha,
  writeFiles,
  type LineStatus,
  type TestCaseResult,
  type Trust,
  type Workspace,
} from "@testingtool/sandbox";

export interface RoundRun {
  /** False when the test file crashed before Mocha could report (e.g. a syntax error). */
  reportFound: boolean;
  cases: TestCaseResult[];
  coverage: Coverage | null;
  lineStatus: LineStatus | null;
  stderrTail: string;
}

export interface TestSession {
  prepare(): Promise<void>;
  run(testFile: { path: string; content: string }): Promise<RoundRun>;
  dispose(): Promise<void>;
}

export type SessionSource =
  /** A single pasted file (already converted to CommonJS if needed). */
  | { kind: "paste"; fileName: string; code: string }
  /** A project folder on disk, e.g. a BugsJS checkout. */
  | { kind: "dir"; dir: string };

export interface DockerSessionOptions {
  source: SessionSource;
  /** The file under test, relative to the project root. */
  targetFile: string;
  image: string;
  trust: Trust;
  timeoutMs?: number;
}

/** Mocha that still runs on the chosen Node (BugsJS needs Node 8). */
function mochaFor(image: string): string {
  return /^node:(4|5|6|7|8|9|10|11|12|13)\b/.test(image) ? "mocha@5.2.0" : "mocha@11.8.0";
}

export class DockerSession implements TestSession {
  private ws: Workspace | null = null;
  private tempDir: string | null = null;

  constructor(private readonly opts: DockerSessionOptions) {}

  async prepare(): Promise<void> {
    let sourceDir: string;
    let hasMocha = false;
    if (this.opts.source.kind === "paste") {
      this.tempDir = mkdtempSync(path.join(tmpdir(), "tt-run-"));
      writeFileSync(path.join(this.tempDir, this.opts.source.fileName), this.opts.source.code);
      writeFileSync(path.join(this.tempDir, "package.json"), JSON.stringify({ name: "tt-subject", version: "1.0.0", private: true }, null, 2));
      sourceDir = this.tempDir;
    } else {
      sourceDir = this.opts.source.dir;
      try {
        const pkg = JSON.parse(readFileSync(path.join(sourceDir, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
        hasMocha = Boolean(pkg["devDependencies"]?.["mocha"] ?? pkg["dependencies"]?.["mocha"]);
      } catch {
        hasMocha = false;
      }
    }
    this.ws = await createWorkspace({ image: this.opts.image, sourceDir });
    const tools = ["nyc@15", ...(hasMocha ? [] : [mochaFor(this.opts.image)])];
    const result = await install(this.ws, { trust: this.opts.trust, tools });
    if (!result.ok) throw new Error(`Installing dependencies failed:\n${result.logTail}`);
  }

  async run(testFile: { path: string; content: string }): Promise<RoundRun> {
    if (!this.ws) throw new Error("prepare() first");
    await writeFiles(this.ws, { [testFile.path]: testFile.content });
    const run = await runMocha(this.ws, {
      mochaArgs: [path.posix.dirname(testFile.path) + "/"],
      coverage: { include: [this.opts.targetFile] },
      timeoutMs: this.opts.timeoutMs ?? 300_000,
    });
    const target = this.opts.targetFile.replace(/\\/g, "/");
    const file = run.coverage?.files[target];
    return {
      reportFound: run.reportFound,
      cases: run.cases,
      coverage: file ? { line: file.lines.pct, branch: file.branches.pct } : null,
      lineStatus: run.coverage?.lineStatus[target] ?? null,
      stderrTail: run.stderrTail,
    };
  }

  async dispose(): Promise<void> {
    if (this.ws) await disposeWorkspace(this.ws);
    if (this.tempDir) rmSync(this.tempDir, { recursive: true, force: true });
    this.ws = null;
    this.tempDir = null;
  }
}
