/**
 * Prompt for the Repairer agent: fix a failing test (at most 2 tries). A test that still fails
 * after the last try is kept and reported as a possible bug in the code.
 */
import { apiRules, projectRules, type ApiContext, type ProjectContext } from "../test-file.ts";
import { ESM_NOTE, isEsModule } from "./write-tests.ts";

export const REPAIR_TEST_ID = "repair-test";

export interface RepairTestInput {
  fileName: string;
  source: string;
  testName: string;
  body: string;
  failure: { message: string; expected?: string; actual?: string };
  /** What the code is meant to do (its documented intent). */
  intentSummary: string;
  /** Inputs the previous correction changed, so it was rejected. */
  lostInputs?: string[];
  /** Project mode: the test may also use `pkg` and the listed dev tools. */
  project?: ProjectContext;
  /** The file's routes, when the run writes API tests. */
  api?: ApiContext;
}

export const REPAIR_TEST_SYSTEM = `You fix a unit test that failed.

AI-written tests often have a wrong expectation. Correct the test so it checks the documented behaviour.

Rules:
- Keep the test's purpose and name. Change only what is needed: usually the expected value or the kind of assertion.
- Keep every input: the test must call the code with the same values as before. Correct only what the test expects, or its setup. A correction that changes an input is rejected.
- If the test already matches the documented behaviour, the code is wrong, not the test: return the body unchanged.
- The expected value must follow the documented intent given below. Never weaken the test into something that always passes (no empty bodies, no try/catch that swallows failures, no assert.ok(true)).
- The body is plain JavaScript statements inside \`async function () { ... }\`, using only \`assert\` (Node's assert module) and \`mod\` (the file under test).`;

export function repairTestPrompt(input: RepairTestInput): { system: string; input: string } {
  const failure = [
    `message: ${input.failure.message}`,
    input.failure.expected !== undefined ? `expected (by the test): ${input.failure.expected}` : "",
    input.failure.actual !== undefined ? `actual (from the code): ${input.failure.actual}` : "",
  ].filter(Boolean);
  return {
    system: REPAIR_TEST_SYSTEM,
    input: [
      `File under test: ${input.fileName}`,
      `What the code is meant to do: ${input.intentSummary}`,
      ...(input.project ? [projectRules(input.project)] : []),
      ...(input.api ? [apiRules(input.api)] : []),
      ...(input.project && isEsModule(input.source) ? [ESM_NOTE] : []), // a repo file runs as written; a pasted file is converted to CommonJS first
      "",
      `Test "${input.testName}":`,
      input.body,
      "",
      "How it failed:",
      ...failure,
      ...(input.lostInputs?.length ? ["", `Your previous correction was rejected because it no longer used these inputs: ${input.lostInputs.join("; ")}.`] : []),
      "",
      "Source of the file under test:",
      input.source,
    ].join("\n"),
  };
}

export const REPAIR_TEST_SCHEMA = {
  type: "object",
  properties: {
    body: { type: "string", description: "The corrected test body" },
    note: { type: "string", description: "One sentence: what was changed and why" },
  },
  required: ["body", "note"],
} as const;

export function parseRepairTest(raw: unknown): { body: string; note: string } {
  const r = raw as { body?: unknown; note?: unknown } | null;
  if (!r || typeof r.body !== "string" || r.body.trim() === "") throw new Error('Expected an object with a non-empty "body"');
  const body = r.body.trim();
  if (/assert\.ok\(\s*true\s*\)|^\s*$/.test(body)) throw new Error("The repaired test does not check anything");
  return { body, note: typeof r.note === "string" ? r.note.trim() : "" };
}
