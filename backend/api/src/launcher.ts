/**
 * The real launcher: the same engine the CLI runs (backend/engine/src/cli.ts), started for a UI request.
 *
 * - Pasted code runs in a Docker session as a single file (converted to CommonJS if needed).
 * - A Git URL is cloned on the host with `git clone --depth 1` (this only downloads files: no hooks,
 *   no install scripts, symlinks disabled), then the project runs in Docker with
 *   `npm ci --ignore-scripts` (trust "user"), with no network during test runs.
 * - The Gemini key stays in this process; nothing secret goes into Docker.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { apiTools, DockerSession, fakeableImports, projectContext, RunStore, runEngine, toCommonJs, type SessionSource } from "@testingtool/engine";
import { GeminiClient, Generator, pickFlashLite } from "@testingtool/generator";
import type { Launcher, StartRunRequest } from "./runs.ts";

const run = promisify(execFile);
const IMAGE = "node:22-slim";
const MAX_TESTS_PER_ROUND = 6;

/** Clone a public repository, shallow, without following symlinks out of it. */
export async function cloneRepo(url: string, ref: string | undefined, dir: string): Promise<void> {
  try {
    await run("git", ["-c", "core.symlinks=false", "clone", "--depth", "1", "--single-branch", ...(ref ? ["--branch", ref] : []), "--", url, dir], {
      timeout: 180_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, // never wait for a password
    });
  } catch (e) {
    const msg = (e as { stderr?: string }).stderr?.trim().split("\n").at(-1) ?? (e as Error).message;
    throw new Error(`Could not clone ${url}${ref ? ` at ${ref}` : ""}: ${msg}`);
  }
}

/** Read a file of the clone, refusing anything that resolves outside it. */
function readInside(dir: string, rel: string): string {
  const root = realpathSync(dir);
  const file = path.join(root, rel);
  if (!existsSync(file)) throw new Error(`${rel} is not in the repository.`);
  const real = realpathSync(file);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`${rel} points outside the repository.`);
  return readFileSync(real, "utf8");
}

export function realLauncher(opts: { repoRoot: string; runsDir: string }): Launcher {
  let model: string | undefined;
  return async (runId: string, req: StartRunRequest, emit) => {
    const client = new GeminiClient();
    model ??= process.env["GEMINI_MODEL"] || pickFlashLite(await client.listModels()) || undefined;
    if (!model) throw new Error("No Gemini Flash-Lite or Flash model is available to this API key.");
    const store = new RunStore(opts.runsDir, runId);

    let targetFile: string;
    let source: string;
    let sessionSource: SessionSource;
    let readme: string | undefined;
    let project;
    if (req.input.kind === "paste") {
      targetFile = req.input.fileName;
      source = req.code ?? "";
      sessionSource = { kind: "paste", fileName: targetFile, code: toCommonJs(source) };
    } else {
      const dir = path.join(store.dir, "repo");
      mkdirSync(store.dir, { recursive: true });
      await cloneRepo(req.input.url, req.input.ref, dir);
      targetFile = req.input.filePath;
      source = readInside(dir, targetFile);
      for (const f of ["README.md", "Readme.md", "readme.md"]) {
        if (existsSync(path.join(dir, f))) {
          readme = readInside(dir, f);
          break;
        }
      }
      sessionSource = { kind: "dir", dir };
      project = existsSync(path.join(dir, "package.json")) ? { ...projectContext(dir), fakes: fakeableImports(source) } : undefined;
    }
    // The UI shows the code under test on the run page, also after a reload.
    writeFileSync(path.join(store.dir, "source.json"), JSON.stringify({ fileName: targetFile, code: source }));
    writeFileSync(path.join(store.dir, "spec.json"), JSON.stringify({ input: req.input, targetFile, settings: req.settings }, null, 2));

    const generator = new Generator({
      client,
      model,
      cacheDir: path.join(opts.repoRoot, ".cache", "llm"),
      dailyCallLimit: Number(process.env["GEMINI_DAILY_CALL_LIMIT"] || 400),
      maxCallsPerRun: 60,
    });
    const final = await runEngine({
      runId,
      input: req.input,
      source,
      targetFile,
      ...(readme !== undefined ? { readme } : {}),
      ...(project ? { project } : {}),
      settings: req.settings,
      maxTestsPerRound: MAX_TESTS_PER_ROUND,
      writer: generator,
      session: new DockerSession({ source: sessionSource, targetFile, image: IMAGE, trust: "user", tools: apiTools(targetFile, source, req.settings) }),
      store,
      onEvent: emit,
      manifestExtras: { image: IMAGE, trust: "user", gitCommit: null },
    });
    if (!final.stop) throw new Error("The run ended without a stop reason.");
  };
}
