/**
 * Prompt: repair a test that the oracle judged to be WRONG (a test bug, not a code bug).
 * Only ever used after that verdict. Code bugs are reported, never "repaired away".
 */
import { projectRules, type ProjectContext } from "../test-file.ts";

export const REPAIR_TEST_ID = "repair-test";

export interface RepairTestInput {
  fileName: string;
  source: string;
  testName: string;
  body: string;
  failure: { message: string; expected?: string; actual?: string };
  /** Why the oracle decided the test (not the code) is wrong. */
  verdictEvidence: string;
  /** What the code is meant to do, as the oracle saw it. */
  intentSummary: string;
  /** Project mode: the test may also use `pkg` and the listed dev tools. */
  project?: ProjectContext;
}

export const REPAIR_TEST_SYSTEM = `You fix a unit test that has a wrong expectation.

A separate judge has already decided that the TEST is wrong and the code behaves as documented. Your job is to correct the test so it checks the documented behaviour.

Rules:
- Keep the test's purpose and name. Change only what is needed: usually the expected value or the kind of assertion.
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
      `The judge's reason the test is wrong: ${input.verdictEvidence}`,
      "",
      `Test "${input.testName}":`,
      input.body,
      "",
      "How it failed:",
      ...failure,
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
