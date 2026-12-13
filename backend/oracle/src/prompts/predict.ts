/**
 * Oracle stage 1: BLIND prediction of the expected outcome.
 *
 * Before the judge learns what the code actually did, it writes down what the
 * documentation says should happen for this test's call. It sees only intent
 * (signature, names, JSDoc, comments, README, documented promises) and the test's code:
 * never the function body, never the actual result. This keeps the judge from simply
 * trusting the code, which is the whole point of the oracle.
 *
 * Known threat (paper, threats section): the test's code contains its own expected value,
 * which can pull the prediction toward the test.
 */
import { describeIntent, projectRules } from "@testingtool/generator";
import type { OracleCase } from "../types.ts";

export const PREDICT_ID = "predict-expected";

export const PREDICT_SYSTEM = `You read the documentation of JavaScript functions and say what SHOULD happen for a given call.

You are NOT shown the implementation, on purpose. Decide only from the documentation, the names and the signatures.

Rules:
- Look at what the test calls and with which inputs. Ignore what the test itself claims the answer is; work the answer out from the documentation.
- If the documentation determines the outcome (a value, a thrown error, a rejected promise), set "documented" to true and state the outcome precisely in "expected", e.g. "returns 90" or "throws RangeError".
- If the documentation does not say what happens for this input, set "documented" to false and explain what is missing in "expected". Do not guess.
- In "basis", quote or name the piece of documentation you relied on.`;

/** Everything the oracle may know about a case, as text. Shared with the vote prompt. Never includes a unit's source. */
export function intentText(c: OracleCase): string {
  const lines = [
    `File under test: ${c.fileName}`,
    `\`mod\` is require("./${c.fileName}"). Exported names: ${c.exportedNames.join(", ") || "(none found)"}.`,
    ...(c.project ? [projectRules(c.project)] : []),
    "",
    "What the functions are meant to do (from names, signatures and docs; the implementation is hidden):",
    c.units.map((u) => describeIntent(u.name, u.intent)).join("\n") || "(no documentation found)",
  ];
  if (c.clauses.length > 0) {
    lines.push("", "Documented promises:", ...c.clauses.map((k) => `- ${k.text}`));
  }
  return lines.join("\n");
}

export function testText(c: OracleCase): string {
  return [`Test "${c.test.name}" (runs inside async function () { ... }, with \`assert\` and \`mod\`):`, c.test.body].join("\n");
}

export function predictPrompt(c: OracleCase): { system: string; input: string } {
  return {
    system: PREDICT_SYSTEM,
    input: [intentText(c), "", testText(c), "", "What does the documentation say should happen for the call(s) this test makes?"].join("\n"),
  };
}

export const PREDICT_SCHEMA = {
  type: "object",
  properties: {
    documented: { type: "boolean", description: "True if the documentation determines the outcome" },
    expected: { type: "string", description: "The documented outcome, or what the documentation leaves open" },
    basis: { type: "string", description: "The documentation relied on" },
  },
  required: ["documented", "expected", "basis"],
} as const;

export interface Prediction {
  documented: boolean;
  expected: string;
  basis: string;
}

export function parsePrediction(raw: unknown): Prediction {
  const r = raw as Partial<Prediction> | null;
  if (!r || typeof r.documented !== "boolean" || typeof r.expected !== "string" || !r.expected.trim()) {
    throw new Error('Expected {"documented": boolean, "expected": string, "basis": string}');
  }
  return { documented: r.documented, expected: r.expected.trim(), basis: typeof r.basis === "string" ? r.basis.trim() : "" };
}
