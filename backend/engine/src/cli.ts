/**
 * Run TestingTool from the terminal.
 *
 *   npm run tt -- path/to/file.js [--target 90] [--rounds 6] [--tests 6] [--image node:22-slim] [--no-intent] [--no-oracle]
 *   npm run tt -- --dir path/to/project --file lib/x.js [--image node:8] [--trust benchmark]
 *   npm run tt -- --resume <runId>
 *
 * Reads GEMINI_API_KEY (and optionally GEMINI_MODEL, GEMINI_DAILY_CALL_LIMIT) from the repo's .env.
 * Everything about the run is saved in runs/<runId>/.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { RunEvent, RunInput } from "@testingtool/core";
import { GeminiClient, Generator, pickFlashLite, type ProjectContext } from "@testingtool/generator";
import { Oracle } from "@testingtool/oracle";
import type { Trust } from "@testingtool/sandbox";
import { RunStore } from "./checkpoint.ts";
import { runEngine } from "./engine.ts";
import { projectContext } from "./project.ts";
import { DockerSession, type SessionSource } from "./session.ts";
import { toCommonJs } from "./to-commonjs.ts";

const REPO = path.resolve(import.meta.dirname, "../../..");
const RUNS = path.join(REPO, "runs");

interface RunSpec {
  input: RunInput;
  targetFile: string;
  source: string; // as the user wrote it
  sessionSource: SessionSource;
  image: string;
  trust: Trust;
  coverageTarget: number;
  maxRounds: number;
  maxTests: number;
  intentCoverage: boolean;
  /** False = the no-oracle baseline (repair every failure). Missing in specs saved before M3 = true. */
  oracle?: boolean;
  readme?: string;
  /** Project mode (--dir): the package name and the dev tools tests may require. */
  project?: ProjectContext;
}

function newRunId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `run-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${randomBytes(2).toString("hex")}`;
}

function gitCommit(): string | null {
  try {
    return execFileSync("git", ["-C", REPO, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function specFromArgs(): RunSpec | { resume: string } {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      target: { type: "string", default: "90" },
      rounds: { type: "string", default: "6" },
      tests: { type: "string", default: "6" },
      image: { type: "string" },
      dir: { type: "string" },
      file: { type: "string" },
      trust: { type: "string" },
      resume: { type: "string" },
      "no-intent": { type: "boolean", default: false },
      "no-oracle": { type: "boolean", default: false },
    },
  });
  if (values.resume) return { resume: values.resume };

  const common = {
    coverageTarget: Number(values.target),
    maxRounds: Number(values.rounds),
    maxTests: Number(values.tests),
    intentCoverage: !values["no-intent"],
    oracle: !values["no-oracle"],
  };
  if (values.dir) {
    if (!values.file) throw new Error("--dir needs --file <path inside the project>");
    const dir = path.resolve(values.dir);
    const targetFile = values.file.replace(/\\/g, "/");
    const readmePath = ["README.md", "Readme.md", "readme.md"].map((f) => path.join(dir, f)).find(existsSync);
    return {
      ...common,
      input: { kind: "git", url: `file://${dir}`, filePath: targetFile },
      targetFile,
      source: readFileSync(path.join(dir, targetFile), "utf8"),
      sessionSource: { kind: "dir", dir },
      image: values.image ?? "node:22-slim",
      trust: (values.trust as Trust | undefined) ?? "user",
      ...(readmePath ? { readme: readFileSync(readmePath, "utf8") } : {}),
      project: projectContext(dir),
    };
  }
  const file = positionals[0];
  if (!file) throw new Error("Usage: npm run tt -- path/to/file.js   (or --dir <project> --file <path>, or --resume <runId>)");
  const code = readFileSync(path.resolve(file), "utf8");
  const fileName = path.basename(file);
  return {
    ...common,
    input: { kind: "paste", fileName },
    targetFile: fileName,
    source: code,
    sessionSource: { kind: "paste", fileName, code: toCommonJs(code) },
    image: values.image ?? "node:22-slim",
    trust: "user", // pasted code never runs install scripts
  };
}

// ── progress printing ────────────────────────────────────────────

const names = new Map<string, string>();
function print(e: RunEvent) {
  switch (e.type) {
    case "run.started":
      console.log(`\nTestingTool run ${e.runId}: ${e.input.kind === "paste" ? e.input.fileName : e.input.filePath} with ${e.model}`);
      console.log(
        `${e.settings.oracle === false ? "No oracle: every failing test is repaired (baseline).\n" : ""}Stops at ${e.settings.coverageTarget}% line and branch coverage${e.settings.intentCoverage === false ? "" : " with every documented promise tested"}, a plateau, or ${e.settings.maxRounds} rounds.\n`,
      );
      break;
    case "step.started":
      if (e.step === "analyze") console.log(`Round ${e.round}`);
      break;
    case "tests.generated":
      for (const t of e.tests) names.set(t.id, t.name);
      console.log(`  wrote ${e.tests.length} new ${e.tests.length === 1 ? "test" : "tests"}`);
      break;
    case "tests.executed": {
      const passed = e.results.filter((r) => r.outcome === "passed").length;
      console.log(`  ran ${e.results.length}: ${passed} passed, ${e.results.length - passed} failed`);
      for (const r of e.results.filter((x) => x.outcome !== "passed")) {
        console.log(`    ✗ ${names.get(r.testId) ?? r.testId}: ${(r.message ?? "").split("\n")[0]}`);
      }
      break;
    }
    case "verdict": {
      const label = { "code-bug": "CODE BUG (reported, test kept)", "test-bug": "test bug (will repair)", unsure: "unsure (set aside)" }[e.verdict];
      console.log(`  ⚖ ${names.get(e.testId) ?? e.testId}: ${label}, votes ${e.votes.map((v) => v.verdict).join(" / ")}`);
      console.log(`      ${e.evidence}`);
      break;
    }
    case "repair":
      console.log(`  🔧 repair ${e.attempt} of ${names.get(e.testId) ?? e.testId}: ${e.outcome}`);
      break;
    case "coverage":
      console.log(`  coverage: ${e.coverage.line}% lines, ${e.coverage.branch}% branches${e.uncoveredLines.length ? ` (never ran: lines ${e.uncoveredLines.join(", ")})` : ""}`);
      if (e.intent) {
        console.log(`  documented promises tested: ${e.intent.covered} of ${e.intent.total}${e.intent.open.length ? ` (still open: ${e.intent.open.join(", ")})` : ""}`);
      }
      break;
    case "budget":
      console.log(`  AI calls this run: ${e.calls}${e.dailyCallsRemaining !== null ? `, ${e.dailyCallsRemaining} left today` : ""}`);
      break;
    case "run.failed":
      console.log(`\nThe run failed: ${e.message}`);
      break;
    case "run.stopped":
      console.log(`\nStopped: ${e.reason} after ${e.rounds} ${e.rounds === 1 ? "round" : "rounds"}, ${e.finalCoverage.line}% lines, ${e.finalCoverage.branch}% branches.`);
      break;
    default:
      break;
  }
}

async function main() {
  const fromArgs = specFromArgs();
  const envFile = path.join(REPO, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  let runId: string;
  let spec: RunSpec;
  let resume;
  if ("resume" in fromArgs) {
    runId = fromArgs.resume;
    if (!RunStore.exists(RUNS, runId)) throw new Error(`No saved run ${runId} in ${RUNS}`);
    const store = new RunStore(RUNS, runId);
    spec = JSON.parse(readFileSync(path.join(store.dir, "spec.json"), "utf8")) as RunSpec;
    resume = store.loadState();
    console.log(`Resuming ${runId} at round ${resume.next?.round}, step ${resume.next?.step}.`);
  } else {
    runId = newRunId();
    spec = fromArgs;
  }
  const store = new RunStore(RUNS, runId);
  if (!resume) writeFileSync(path.join(store.dir, "spec.json"), JSON.stringify(spec, null, 2));

  const client = new GeminiClient();
  const model = process.env["GEMINI_MODEL"] || pickFlashLite(await client.listModels());
  if (!model) throw new Error("No Gemini Flash-Lite or Flash model is available to this API key.");
  const generator = new Generator({
    client,
    model,
    cacheDir: path.join(REPO, ".cache", "llm"),
    dailyCallLimit: Number(process.env["GEMINI_DAILY_CALL_LIMIT"] || 400),
    maxCallsPerRun: 60, // the oracle costs 4 calls per failing test, plus repairs
  });

  const final = await runEngine(
    {
      runId,
      input: spec.input,
      source: spec.source,
      targetFile: spec.targetFile,
      ...(spec.readme !== undefined ? { readme: spec.readme } : {}),
      ...(spec.project ? { project: spec.project } : {}),
      settings: { coverageTarget: spec.coverageTarget, maxRounds: spec.maxRounds, testKinds: ["unit"], intentCoverage: spec.intentCoverage, oracle: spec.oracle !== false },
      maxTestsPerRound: spec.maxTests,
      writer: generator,
      judge: new Oracle(generator),
      session: new DockerSession({ source: spec.sessionSource, targetFile: spec.targetFile, image: spec.image, trust: spec.trust }),
      store,
      onEvent: print,
      manifestExtras: { image: spec.image, trust: spec.trust, gitCommit: gitCommit() },
    },
    resume,
  );

  console.log(`\nTests (${final.tests.filter((t) => t.state === "active" || t.state === "reported").length} in the suite):`);
  const note = (t: (typeof final.tests)[number]) =>
    t.state === "reported" ? "  ← CODE BUG reported"
    : t.state === "set-aside" ? " (set aside: unsure)"
    : t.state === "dropped" ? (t.dropReason === "repair-failed" ? " (dropped: 2 repairs failed)" : " (dropped: did not load)")
    : t.repairs ? ` (repaired ${t.repairs}×)` : "";
  for (const t of final.tests) {
    const mark = t.state === "dropped" || t.state === "set-aside" ? "–" : t.lastOutcome === "passed" ? "✓" : "✗";
    console.log(`  ${mark} [round ${t.round}] ${t.name}${note(t)}`);
  }
  const bugs = final.tests.filter((t) => t.state === "reported");
  if (bugs.length > 0) {
    console.log(`\nBugs found (${bugs.length}):`);
    for (const t of bugs) console.log(`  • ${t.name}\n      expected: ${t.judgement?.expected}\n      actual:   ${t.judgement?.actual}\n      why:      ${t.judgement?.evidence}`);
  }
  console.log(`\nAI usage: ${generator.usage.calls} calls, ${generator.usage.cachedCalls} from cache, ${generator.usage.inputTokens + generator.usage.outputTokens} tokens.`);
  console.log(`Saved in ${path.relative(REPO, store.dir)} (checkpoint.json, events.jsonl, manifest.json).`);
  if (final.stop?.reason === "quota") console.log(`Resume tomorrow with: npm run tt -- --resume ${runId}`);
}

main().catch((e: unknown) => {
  console.error(`\n${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
