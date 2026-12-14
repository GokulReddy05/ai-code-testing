/**
 * The TestPilot baseline, re-implemented on Gemini from the paper (Schäfer, Nadi, Eghbali, Tip,
 * "An Empirical Evaluation of Using Large Language Models for Automated Unit Test Generation",
 * IEEE TSE 2024, arXiv:2302.06527, Algorithm 2).
 *
 * Faithful to the paper:
 * - Prompt = Mocha scaffold + function metadata as comments, in the paper's order:
 *   usage snippets, error message, doc comment, function body, signature (§2.2).
 * - Prompt refiners: FnBodyIncluder, SnippetIncluder, DocCommentIncluder in all combinations,
 *   starting from the signature-only base prompt (§2.1).
 * - Snippets: fenced code blocks in the project's Markdown files that textually contain the
 *   function's name (Documentation Miner).
 * - One test per prompt, temperature 0. Duplicates (ignoring comments) are run once.
 * - RetryWithError: a failing test gets ONE retry prompt ("the test above fails with the
 *   following error: … fixed test:"), never a retry of a retry.
 * - The final suite keeps PASSING tests only; failing tests are discarded (§3.1 RQ1, §7).
 *
 * Deviations (stated in the paper's threats section):
 * - Gemini Flash-Lite instead of gpt-3.5-turbo; 1 completion per prompt instead of 5 (free-tier quota).
 * - A budget of 60 model requests per bug, the same as TestingTool, so the comparison is fair:
 *   2/3 for initial prompts (round-robin over functions, richest prompt first), 1/3 for retries.
 * - Functions come from the analyzer of the bug's target file, not a dynamic API explorer.
 * - Tests run inside `async function () {}` (like TestingTool's) instead of `function (done)`,
 *   so the "forgot to call done()" timeout class does not occur.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Script } from "node:vm";
import { analyzeFile } from "@testingtool/analyzer";
import type { Unit } from "@testingtool/core";
import type { RoundRun, TestSession } from "@testingtool/engine";
import { assembleTestFile, registerPromptFile, type Generator, type ProjectContext } from "@testingtool/generator";

export const TESTPILOT_ID = "testpilot";
registerPromptFile(TESTPILOT_ID, new URL("./testpilot.ts", import.meta.url));

export const TESTPILOT_SYSTEM = `You complete JavaScript unit tests written with Mocha and Node's assert module.

The prompt is the beginning of a test file. Complete the last, unfinished test: write the statements of its body.
The body runs inside \`async function () { ... }\`, so use \`await\` for promises instead of calling done().
These names are already defined: \`assert\`, \`mod\` (the file under test, see the prompt), \`pkg\` (the package).`;

const SCHEMA = {
  type: "object",
  properties: { body: { type: "string", description: "The statements inside the test function" } },
  required: ["body"],
} as const;

type Info = "snippets" | "doc" | "body";
/** Prompt variants per function, richest first. "Base" (signature only) is []. */
export const VARIANTS: Info[][] = [["snippets", "doc", "body"], [], ["body"], ["doc"], ["snippets"], ["doc", "body"], ["snippets", "body"], ["snippets", "doc"]];

export interface FunctionInfo {
  name: string;
  signature: string;
  body: string;
  doc: string | null;
  snippets: string[];
}

/** Fenced code blocks in the project's Markdown files (top level and docs/), as the Documentation Miner does. */
export function markdownSnippets(dir: string): string[] {
  const files: string[] = [];
  const visit = (d: string, depth: number) => {
    for (const f of readdirSync(d)) {
      if (f === "node_modules" || f.startsWith(".")) continue;
      const p = path.join(d, f);
      const st = statSync(p);
      if (st.isDirectory() && depth < 2 && /^(docs?|documentation)$/i.test(f)) visit(p, depth + 1);
      else if (st.isFile() && /\.md$/i.test(f)) files.push(p);
    }
  };
  visit(dir, 0);
  return files.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]!.trimEnd()));
}

function docComment(u: Unit): string | null {
  const i = u.intent;
  const lines = [
    ...(i.summary ? [i.summary] : []),
    ...i.params.map((p) => `@param ${p.type ? `{${p.type}} ` : ""}${p.name}${p.doc ? ` ${p.doc}` : ""}`),
    ...(i.returns ? [`@returns ${i.returns.type ? `{${i.returns.type}} ` : ""}${i.returns.doc ?? ""}`.trim()] : []),
    ...i.throws.map((t) => `@throws ${t.type ? `{${t.type}} ` : ""}${t.doc ?? ""}`.trim()),
    ...i.otherTags,
  ];
  return lines.length === 0 ? null : ["/**", ...lines.map((l) => ` * ${l}`), " */"].join("\n");
}

/**
 * The functions TestPilot targets: every callable unit of the target file.
 * The original TestPilot only targets a package's public API. We also include units marked @private,
 * so the baseline and TestingTool test the same functions of the same file (a fair, same-target comparison).
 */
export function functionsOf(targetFile: string, source: string, snippets: readonly string[]): FunctionInfo[] {
  return analyzeFile(targetFile, source)
    .filter((u) => u.kind !== "route")
    .map((u) => {
      const short = u.name.split(".").at(-1)!;
      return {
        name: u.name,
        signature: u.intent.signature,
        body: u.source,
        doc: docComment(u),
        // At most 3 snippets of at most 40 lines, to keep prompts within the free tier.
        snippets: snippets.filter((s) => new RegExp(`\\b${short.replace(/[$]/g, "\\$")}\\b`).test(s)).slice(0, 3).map((s) => s.split("\n").slice(0, 40).join("\n")),
      };
    });
}

const comment = (text: string) => text.split("\n").map((l) => `// ${l}`).join("\n");

/** The prompt text, in the paper's order: snippets, error, doc comment, body, signature. */
export function testpilotPrompt(fn: FunctionInfo, info: readonly Info[], ctx: { targetFile: string; project?: ProjectContext }, retry?: { test: string; error: string }): string {
  const pkgName = ctx.project?.name ?? "package-under-test";
  const parts = ["let mocha = require('mocha');", "let assert = require('assert');", `let pkg = require('${pkgName}');`, `let mod = require('./${ctx.targetFile}');`];
  if (info.includes("snippets")) fn.snippets.forEach((s, n) => parts.push(`// usage #${n + 1}`, comment(s)));
  if (info.includes("doc") && fn.doc) parts.push(comment(fn.doc));
  if (info.includes("body")) parts.push(comment(fn.body));
  parts.push(`// ${ctx.targetFile}: ${fn.signature}`);
  parts.push(`describe('test ${pkgName}', function() {`);
  if (retry) {
    parts.push(`  it('test ${fn.name}', async function() {`, retry.test.split("\n").map((l) => `    ${l}`).join("\n"), "  })", "", "  // the test above fails with the following error:", comment(`  ${retry.error}`), "  // fixed test:");
  }
  parts.push(`  it('test ${fn.name}', async function() {`);
  return parts.join("\n");
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s+/g, " ").trim();
function compiles(body: string): boolean {
  try {
    new Script(`(async function () {\n${body}\n})`);
    return true;
  } catch {
    return false;
  }
}

export interface TestPilotTest {
  id: string;
  fn: string;
  variant: string;
  body: string;
  outcome: "passed" | "failed";
  error?: string;
  /** The retry generated for this test after it failed (RetryWithError), if any. */
  retry?: { body: string; outcome: "passed" | "failed"; error?: string };
}

export interface TestPilotRun {
  tests: TestPilotTest[];
  requests: number;
  /** Coverage of the final suite (passing tests only, as in the paper). */
  finalRun: RoundRun | null;
  budgetUsed: boolean;
}

/** Run TestPilot on one target file in an already-prepared session. */
export async function runTestPilot(opts: {
  generator: Generator;
  session: TestSession;
  targetFile: string;
  source: string;
  projectDir: string;
  project?: ProjectContext;
  maxRequests?: number;
}): Promise<TestPilotRun> {
  const max = opts.maxRequests ?? 60;
  const ctx = { targetFile: opts.targetFile, ...(opts.project ? { project: opts.project } : {}) };
  const fns = functionsOf(opts.targetFile, opts.source, markdownSnippets(opts.projectDir));
  let requests = 0;
  const ask = async (prompt: string) => {
    requests++;
    const r = await opts.generator.ask({
      purpose: "testpilot",
      promptId: TESTPILOT_ID,
      prompt: { system: TESTPILOT_SYSTEM, input: prompt },
      schema: SCHEMA,
      parse: (raw) => {
        const body = (raw as { body?: unknown } | null)?.body;
        if (typeof body !== "string" || !body.trim()) throw new Error('Expected {"body": string}');
        return body.trim();
      },
    });
    return r;
  };

  // Initial prompts: round-robin over functions, richest variant first, skipping variants that add nothing.
  const queue: Array<{ fn: FunctionInfo; info: Info[] }> = [];
  for (const info of VARIANTS) {
    for (const fn of fns) {
      if (info.includes("snippets") && fn.snippets.length === 0) continue;
      if (info.includes("doc") && !fn.doc) continue;
      queue.push({ fn, info });
    }
  }
  const seen = new Set<string>();
  const tests: TestPilotTest[] = [];
  const initialBudget = Math.floor((max * 2) / 3);
  for (const { fn, info } of queue) {
    if (requests >= initialBudget) break;
    const body = await ask(testpilotPrompt(fn, info, ctx));
    const key = stripComments(body);
    if (seen.has(key)) continue;
    seen.add(key);
    tests.push({ id: `tp${tests.length + 1}`, fn: fn.name, variant: info.length === 0 ? "base" : info.join("+"), body, outcome: "failed" });
  }

  const runAll = async (bodies: Array<{ id: string; body: string }>) => {
    const runnable = bodies.filter((b) => compiles(b.body));
    const out = new Map<string, { outcome: "passed" | "failed"; error?: string }>();
    for (const b of bodies) if (!compiles(b.body)) out.set(b.id, { outcome: "failed", error: "SyntaxError: the test does not parse" });
    if (runnable.length > 0) {
      const run = await opts.session.run(assembleTestFile(opts.targetFile, runnable.map((b) => ({ name: b.id, body: b.body })), opts.project));
      const byTitle = new Map(run.cases.map((c) => [c.title, c]));
      for (const b of runnable) {
        const c = byTitle.get(b.id);
        out.set(b.id, c?.outcome === "passed" ? { outcome: "passed" } : { outcome: "failed", error: (c?.message ?? (run.reportFound ? "The test did not run." : run.stderrTail)).slice(0, 600) });
      }
    }
    return out;
  };

  for (const [id, r] of await runAll(tests)) {
    const t = tests.find((x) => x.id === id)!;
    t.outcome = r.outcome;
    if (r.error) t.error = r.error;
  }

  // RetryWithError: one retry per failing test, while the budget lasts.
  const retried: TestPilotTest[] = [];
  for (const t of tests.filter((x) => x.outcome === "failed")) {
    if (requests >= max) break;
    const fn = fns.find((f) => f.name === t.fn)!;
    const variant = VARIANTS.find((v) => (v.length === 0 ? "base" : v.join("+")) === t.variant) ?? [];
    const body = await ask(testpilotPrompt(fn, variant, ctx, { test: t.body, error: t.error ?? "failed" }));
    if (seen.has(stripComments(body))) continue;
    seen.add(stripComments(body));
    t.retry = { body, outcome: "failed" };
    retried.push(t);
  }
  for (const [id, r] of await runAll(retried.map((t) => ({ id: t.id, body: t.retry!.body })))) {
    const t = tests.find((x) => x.id === id)!;
    t.retry = { body: t.retry!.body, outcome: r.outcome, ...(r.error ? { error: r.error } : {}) };
  }

  // The final suite: passing tests only, run once more for coverage.
  const suite = tests.flatMap((t) => (t.outcome === "passed" ? [{ name: t.id, body: t.body }] : t.retry?.outcome === "passed" ? [{ name: `${t.id}-retry`, body: t.retry.body }] : []));
  const finalRun = suite.length > 0 ? await opts.session.run(assembleTestFile(opts.targetFile, suite, opts.project)) : null;
  return { tests, requests, finalRun, budgetUsed: requests >= max };
}
