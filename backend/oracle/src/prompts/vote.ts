/**
 * Oracle stage 2: ONE vote on a failing test. Asked 3 times at temperature 0.7, each
 * with its own seed; the majority decides (see oracle.ts).
 *
 * The voter sees the same intent as stage 1 (still no function body), plus the failure
 * and the blind prediction, and answers: is the TEST wrong, or the CODE?
 */
import type { VerdictKind } from "@testingtool/core";
import type { OracleCase } from "../types.ts";
import { intentText, testText, type Prediction } from "./predict.ts";

export const VOTE_ID = "oracle-vote";

export const VOTE_SYSTEM = `You judge a failing unit test that an AI wrote. Either the TEST is wrong or the CODE is wrong. Decide which, from the documentation only.

You are NOT shown the implementation, on purpose: what the code does now is exactly what is in question.

Answer with one verdict:
- "code-bug": the test expects what the documentation promises, and the code did something else. The code is wrong.
- "test-bug": the test is wrong. Its expectation contradicts the documentation (for example a miscalculated value, or the wrong error type), or the test itself is broken (it calls a name that is not exported, misuses assert, or has a syntax or reference error of its own).
- "unsure": the documentation does not say what should happen in this case, so neither side can be shown wrong.

Rules:
- The documentation outranks both the test and the code's current behaviour.
- Do not pick "code-bug" just because the test looks reasonable, or "test-bug" just because the code's answer looks plausible. Point to the documentation.
- "confidence" is from 0 to 1. "reason" is one or two plain sentences that cite the documentation.`;

export function votePrompt(c: OracleCase, prediction: Prediction): { system: string; input: string } {
  const f = c.failure;
  return {
    system: VOTE_SYSTEM,
    input: [
      intentText(c),
      "",
      testText(c),
      "",
      "How the test failed:",
      `message: ${f.message}`,
      f.expected !== undefined ? `expected (by the test): ${f.expected}` : "",
      f.actual !== undefined ? `actual (from the code): ${f.actual}` : "",
      "",
      "A reader of the documentation, who saw neither the code nor the result, predicted:",
      prediction.documented ? `documented outcome: ${prediction.expected}` : `the documentation does not decide this: ${prediction.expected}`,
      prediction.basis ? `based on: ${prediction.basis}` : "",
      "",
      "Is the test wrong, or the code?",
    ]
      .filter((s, i, a) => s !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}

export const VOTE_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["code-bug", "test-bug", "unsure"] },
    confidence: { type: "number", description: "0 to 1" },
    reason: { type: "string", description: "One or two sentences citing the documentation" },
  },
  required: ["verdict", "confidence", "reason"],
} as const;

export interface Ballot {
  verdict: VerdictKind;
  confidence: number;
  reason: string;
}

const KINDS: readonly VerdictKind[] = ["code-bug", "test-bug", "unsure"];

export function parseBallot(raw: unknown): Ballot {
  const r = raw as { verdict?: unknown; confidence?: unknown; reason?: unknown } | null;
  if (!r || !KINDS.includes(r.verdict as VerdictKind) || typeof r.confidence !== "number" || Number.isNaN(r.confidence)) {
    throw new Error('Expected {"verdict": "code-bug" | "test-bug" | "unsure", "confidence": number, "reason": string}');
  }
  return {
    verdict: r.verdict as VerdictKind,
    confidence: Math.min(1, Math.max(0, r.confidence)),
    reason: typeof r.reason === "string" ? r.reason.trim() : "",
  };
}
