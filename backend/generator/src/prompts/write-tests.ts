/**
 * Prompt: write new unit tests for one file.
 *
 * Key methodological choice (state it in the paper): the test writer sees the code,
 * but is told to write each assertion from what the code is MEANT to do (names, docs,
 * signature), not from what the implementation happens to return. That is what lets
 * a generated test fail on a real bug instead of locking the bug in.
 */
import type { IntentClause, IntentSpec, Unit } from "@testingtool/core";
import { apiRules, projectRules, type ApiContext, type ProjectContext } from "../test-file.ts";

export const WRITE_TESTS_ID = "write-tests";

export interface WriteTestsInput {
  /** Path of the file under test, relative to the project root, e.g. "pricing.js". */
  fileName: string;
  /** The whole file, so the model sees helpers and constants too. */
  source: string;
  units: Unit[];
  /** Lines no test has run yet (empty on the first round). */
  uncoveredLines: number[];
  /** Names already used, so the model doesn't repeat itself. */
  existingTestNames: string[];
  maxTests: number;
  /** Documented promises that no test checks yet (intent coverage). Omit for code-coverage-only runs. */
  openClauses?: IntentClause[];
  /** Project mode: tests may also use `pkg` and the listed dev tools. Omit for a pasted file. */
  project?: ProjectContext;
  /** The file's routes, when the run writes API tests. */
  api?: ApiContext;
}

export const WRITE_TESTS_SYSTEM = `You write unit tests for JavaScript and TypeScript code.

Rules:
- Each test checks ONE behaviour.
- Write every expected value from what the code is MEANT to do: its name, documentation, parameter names and types. Do NOT copy whatever the implementation happens to return. If the documentation and the implementation disagree, follow the documentation; a failing test there is useful.
- Test edge cases the documentation mentions or implies: limits, invalid input, empty input, errors that should be thrown. When a promise describes a range ("from 0 to 100", "0 or more"), test BOTH sides of it: a value just below the allowed range and one just above.
- When you are given a list of documented promises with ids, say in "checks" which promise ids each test checks. Only list a promise if the test really checks it.
- A test body is plain JavaScript statements that run inside \`async function () { ... }\`.
  Two names are already defined: \`assert\` (Node's built-in assert module) and \`mod\` (the result of require() on the file under test).
  Use assert.strictEqual, assert.deepStrictEqual, assert.throws, assert.rejects. Use \`await\` for promises.
- Do not require or import anything else. No network, no file system, no timers longer than 100 ms, no randomness.
- Give each test a short, specific name that says what it checks, like "rejects a negative discount".`;

/** One unit's intent as text (never its body). Shared with the repair prompt. */
export function describeIntent(name: string, i: IntentSpec): string {
  const parts = [`- ${name}: ${i.signature}`];
  if (i.summary) parts.push(`  summary: ${i.summary}`);
  for (const p of i.params) if (p.doc || p.type) parts.push(`  param ${p.name}${p.type ? ` {${p.type}}` : ""}${p.doc ? `: ${p.doc}` : ""}`);
  if (i.returns) parts.push(`  returns${i.returns.type ? ` {${i.returns.type}}` : ""}${i.returns.doc ? `: ${i.returns.doc}` : ""}`);
  for (const t of i.throws) parts.push(`  throws${t.type ? ` {${t.type}}` : ""}${t.doc ? `: ${t.doc}` : ""}`);
  for (const c of i.comments) parts.push(`  comment: ${c}`);
  if (i.readme) parts.push(`  README: ${i.readme.replace(/\s+/g, " ").slice(0, 400)}`);
  return parts.join("\n");
}

/** The file uses import/export (an ES module). */
export function isEsModule(source: string): boolean {
  return /^\s*(?:import\s[^(]|import\s*\{|export\s)/m.test(source);
}

/** How `mod` looks for an ES module loaded with require() (Node 22). Added only for ES modules, so other prompts are unchanged. */
export const ESM_NOTE =
  "This file is an ES module (import/export). `mod` is its exports object: a named export is `mod.name`, and the default export is `mod.default`. Do not use import statements in the test.";

export function writeTestsPrompt(input: WriteTestsInput): { system: string; input: string } {
  const numbered = input.source
    .split(/\r?\n/)
    .map((line, i) => `${String(i + 1).padStart(4)} | ${line}`)
    .join("\n");
  const targets = input.units.filter((u) => u.kind !== "route");
  const sections = [
    `File under test: ${input.fileName}`,
    `\`mod\` is require("./${input.fileName}"). Exported names: ${targets.filter((u) => u.exported && !u.name.includes(".")).map((u) => u.name).join(", ") || "(see source)"}.`,
    ...(input.project && isEsModule(input.source) ? [ESM_NOTE] : []), // a repo file runs as written; a pasted file is converted to CommonJS first
    ...(input.project ? [projectRules(input.project)] : []),
    ...(input.api ? [apiRules(input.api)] : []),
    "",
    `What each function${input.api ? " and route" : ""} is meant to do (from names, signatures and docs):`,
    (input.api ? input.units : targets).map((u) => describeIntent(u.name, u.intent)).join("\n") || "(no functions found)",
    "",
    "Source, with line numbers:",
    numbered,
    "",
    input.uncoveredLines.length > 0
      ? `These lines have NOT been run by any test yet; aim the new tests at them: ${input.uncoveredLines.join(", ")}.`
      : "No tests exist yet. Start with the main behaviour of each exported function, then its edge cases.",
    input.openClauses && input.openClauses.length > 0
      ? `Documented promises that NO test checks yet. Write tests that check them, and put their ids in "checks":\n${input.openClauses.map((c) => `- [${c.id}] ${c.text}`).join("\n")}`
      : "",
    input.existingTestNames.length > 0 ? `Tests that already exist (do not repeat them): ${input.existingTestNames.map((n) => JSON.stringify(n)).join(", ")}.` : "",
    "",
    `Write at most ${input.maxTests} new tests.`,
  ];
  return { system: WRITE_TESTS_SYSTEM, input: sections.filter((s, i, a) => !(s === "" && a[i - 1] === "")).join("\n") };
}

export const WRITE_TESTS_SCHEMA = {
  type: "object",
  properties: {
    tests: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short name of the behaviour checked" },
          body: { type: "string", description: "Statements inside async function () { ... }, using assert and mod" },
          targets: { type: "array", items: { type: "string" }, description: "Names of the functions this test exercises" },
          checks: { type: "array", items: { type: "string" }, description: "Ids of the documented promises this test checks" },
        },
        required: ["name", "body"],
      },
    },
  },
  required: ["tests"],
} as const;

export interface GeneratedTestDraft {
  name: string;
  body: string;
  targets: string[];
  /** Promise ids the model says this test checks (verified by the engine against the lines the test ran). */
  checks: string[];
}

/** Check the reply's shape; drop empty, oversized and duplicate tests. Throws if the shape is wrong. */
export function parseWriteTests(raw: unknown, maxTests: number, existingNames: readonly string[] = []): GeneratedTestDraft[] {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { tests?: unknown }).tests)) {
    throw new Error('Expected an object with a "tests" array');
  }
  const seen = new Set(existingNames.map((n) => n.toLowerCase()));
  const out: GeneratedTestDraft[] = [];
  for (const t of (raw as { tests: unknown[] }).tests) {
    if (!t || typeof t !== "object") continue;
    const { name, body, targets, checks } = t as { name?: unknown; body?: unknown; targets?: unknown; checks?: unknown };
    if (typeof name !== "string" || typeof body !== "string") continue;
    const cleanName = name.trim().slice(0, 200);
    const cleanBody = body.trim();
    if (!cleanName || !cleanBody || cleanBody.length > 6000 || seen.has(cleanName.toLowerCase())) continue;
    seen.add(cleanName.toLowerCase());
    out.push({
      name: cleanName,
      body: cleanBody,
      targets: Array.isArray(targets) ? targets.filter((x): x is string => typeof x === "string") : [],
      checks: Array.isArray(checks) ? [...new Set(checks.filter((x): x is string => typeof x === "string"))] : [],
    });
    if (out.length >= maxTests) break;
  }
  return out;
}
