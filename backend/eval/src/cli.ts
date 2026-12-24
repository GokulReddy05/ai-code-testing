/**
 * Run the BugsJS evaluation from the terminal.
 *
 *   npm run eval -- --project express --bugs 1-5 [--config langgraph|testpilot]
 *
 *   npm run eval -- --project express --bugs 11 --relabel     (label finished langgraph runs again; no AI calls)
 *
 * Re-running the same command continues: finished bugs are skipped, and a bug paused by the
 * daily quota resumes from its checkpoint (cached AI answers make the repeat free).
 * Results: backend/eval/results/<project>/<config>/bug-<N>.json (committed: the paper's data).
 * Runs:    runs/<runId>/ (checkpoint, events, manifest; git-ignored).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { GeminiClient, Generator, pickFlashLite } from "@testingtool/generator";
import { CONFIGS, relabelBug, runBug, type Config } from "./run-bug.ts";
import { parseBugList, prepareSubject, readBugMeta } from "./subjects.ts";

const REPO = path.resolve(import.meta.dirname, "../../..");
const EVAL = path.join(REPO, "backend", "eval");

interface Progress {
  [bug: string]: { runId: string; status: "paused" | "done" | "failed"; message?: string };
}

function gitCommit(): string | null {
  try {
    return execFileSync("git", ["-C", REPO, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: "string", default: "express" },
      bugs: { type: "string" },
      config: { type: "string", default: "langgraph" },
      repo: { type: "string" },
      dataset: { type: "string" },
      relabel: { type: "boolean", default: false },
    },
  });
  const project = values.project!.toLowerCase();
  const config = values.config as Config;
  if (!CONFIGS.includes(config)) throw new Error(`--config must be one of: ${CONFIGS.join(", ")}`);
  if (!values.bugs) throw new Error("Usage: npm run eval -- --project express --bugs 1-5 [--config langgraph|testpilot]");
  const repo = path.resolve(values.repo ?? path.join(EVAL, "subjects", project));
  const dataset = path.resolve(values.dataset ?? path.join(REPO, "..", "bug-dataset"));
  if (!existsSync(path.join(repo, ".git"))) throw new Error(`No ${project} git clone at ${repo} (clone github.com/BugsJS/${project} there, with tags)`);
  const meta = existsSync(dataset) ? readBugMeta(dataset, project) : new Map();

  if (values.relabel) {
    if (config !== "langgraph") throw new Error("--relabel works on langgraph runs only");
    for (const bug of parseBugList(values.bugs)) {
      const subject = prepareSubject({ repo, project, bug, subjectsDir: path.join(EVAL, "subjects"), meta: meta.get(bug) });
      const r = await relabelBug({ subject, runsDir: path.join(REPO, "runs"), resultsDir: path.join(EVAL, "results") });
      console.log(`Bug ${bug} relabelled: ${r.labelled.length} versions, ${JSON.stringify(r.summary)}${r.labelProblem ? `\n  labelling problem: ${r.labelProblem.split("\n")[0]}` : ""}`);
    }
    return;
  }

  const envFile = path.join(REPO, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const client = new GeminiClient();
  const model = process.env["GEMINI_MODEL"] || pickFlashLite(await client.listModels());
  if (!model) throw new Error("No Gemini Flash-Lite or Flash model is available to this API key.");

  const resultsDir = path.join(EVAL, "results");
  const progressFile = path.join(resultsDir, project, config, "progress.json");
  mkdirSync(path.dirname(progressFile), { recursive: true });
  const progress: Progress = existsSync(progressFile) ? (JSON.parse(readFileSync(progressFile, "utf8")) as Progress) : {};
  const saveProgress = () => writeFileSync(progressFile, `${JSON.stringify(progress, null, 2)}\n`);

  const bugs = parseBugList(values.bugs);
  console.log(`BugsJS ${project}, config "${config}", bugs ${bugs.join(", ")}, model ${model}\n`);
  let calls = 0;
  for (const bug of bugs) {
    const p = progress[bug];
    if (p?.status === "done") {
      console.log(`Bug ${bug}: already done, skipped.`);
      continue;
    }
    const runId = p?.runId ?? `eval-${project}-${config}-bug${bug}-${Date.now().toString(36)}`;
    // One generator per bug: the per-run call budget (60) applies to each bug separately.
    const generator = new Generator({
      client,
      model,
      cacheDir: path.join(REPO, ".cache", "llm"),
      dailyCallLimit: Number(process.env["GEMINI_DAILY_CALL_LIMIT"] || 400),
      maxCallsPerRun: 60,
    });
    try {
      const subject = prepareSubject({ repo, project, bug, subjectsDir: path.join(EVAL, "subjects"), meta: meta.get(bug) });
      console.log(`Bug ${bug}: ${subject.changedFiles[0]} on ${subject.nodeImage}${p ? ` (resuming ${runId})` : ""}`);
      const out = await runBug({ subject, config, generator, runsDir: path.join(REPO, "runs"), resultsDir, runId, gitCommit: gitCommit() });
      calls += generator.usage.calls;
      if (out.status === "paused") {
        progress[bug] = { runId, status: "paused" };
        saveProgress();
        console.log(`\nToday's Gemini quota is used up. Run the same command tomorrow to continue from bug ${bug}.`);
        break;
      }
      const s = out.result.summary;
      // A run that crashed (e.g. Gemini unavailable) is not done: the next invocation resumes its checkpoint.
      const crashed = out.result.stop?.reason === "error";
      progress[bug] = crashed ? { runId, status: "failed", message: (out.result.stop?.message ?? "").slice(0, 500) } : { runId, status: "done" };
      saveProgress();
      console.log(
        `  stop: ${out.result.stop?.reason}, coverage ${out.result.coverage?.line ?? "?"}% / ${out.result.coverage?.branch ?? "?"}%, ` +
          `bug revealed: ${s.revealed ? "yes" : "no"}, detected: ${s.detected ? "YES" : "no"}, false alarms: ${s.falseAlarms}, hidden: ${s.hidden}, ` +
          `${out.result.usage.calls} calls${out.result.labelProblem ? `\n  labelling problem: ${out.result.labelProblem.split("\n")[0]}` : ""}`,
      );
    } catch (e) {
      calls += generator.usage.calls;
      const message = e instanceof Error ? e.message : String(e);
      progress[bug] = { runId, status: "failed", message: message.slice(0, 500) };
      saveProgress();
      console.log(`  FAILED: ${message.split("\n")[0]}`);
    }
  }
  console.log(`\nGemini calls this session: ${calls}. Results in ${path.relative(REPO, path.join(resultsDir, project, config))}.`);
}

main().catch((e: unknown) => {
  console.error(`\n${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
