/**
 * The intent-aware oracle: for one failing AI-written test, decide whether the TEST is
 * wrong (repair it), the CODE is wrong (report a bug, keep the test), or the docs don't
 * say (unsure: set it aside).
 *
 *   1 blind prediction (temperature 0)  →  3 votes (temperature 0.7, own seed each)  →  majority
 *
 * Every call goes through Generator.ask(): cached, budgeted, recorded in the manifest.
 * Cost per failing test: 4 calls the first time, 0 on a re-run (cache).
 */
import type { IntentSource, VerdictKind, Vote } from "@testingtool/core";
import { registerPromptFile, type Generator } from "@testingtool/generator";
import { parsePrediction, PREDICT_ID, PREDICT_SCHEMA, predictPrompt, type Prediction } from "./prompts/predict.ts";
import { parseBallot, VOTE_ID, VOTE_SCHEMA, votePrompt, type Ballot } from "./prompts/vote.ts";
import type { OracleCase } from "./types.ts";

registerPromptFile(PREDICT_ID, new URL("./prompts/predict.ts", import.meta.url));
registerPromptFile(VOTE_ID, new URL("./prompts/vote.ts", import.meta.url));

export const VOTES = 3;

/** What the oracle decided, in the shape of the VerdictEvent fields (backend/core/src/events.ts). */
export interface Judgement {
  verdict: VerdictKind;
  votes: [Vote, Vote, Vote];
  confidence: number;
  evidence: string;
  intent: { summary: string; sources: IntentSource[] };
  testExpects: string;
  expected: string;
  actual: string;
  /** Kept for the paper's analysis: the blind prediction and each voter's reason. */
  prediction: Prediction;
  reasons: [string, string, string];
}

/** Majority of the votes. No verdict with 2+ votes (a 1-1-1 split) is "unsure". */
export function majority(ballots: readonly Pick<Ballot, "verdict">[]): VerdictKind {
  const counts = new Map<VerdictKind, number>();
  for (const b of ballots) counts.set(b.verdict, (counts.get(b.verdict) ?? 0) + 1);
  for (const [kind, n] of counts) if (n * 2 > ballots.length) return kind;
  return "unsure";
}

export class Oracle {
  constructor(private readonly generator: Generator) {}

  async judge(c: OracleCase): Promise<Judgement> {
    const prediction = await this.generator.ask({
      purpose: "predict-expected",
      promptId: PREDICT_ID,
      prompt: predictPrompt(c),
      schema: PREDICT_SCHEMA,
      parse: parsePrediction,
    });

    const prompt = votePrompt(c, prediction);
    const ballots: Ballot[] = [];
    // One after another, not in parallel: the free tier's per-minute limit is small.
    for (let sample = 0; sample < VOTES; sample++) {
      ballots.push(await this.generator.ask({ purpose: "oracle-vote", promptId: VOTE_ID, prompt, schema: VOTE_SCHEMA, parse: parseBallot, sample }));
    }

    const verdict = majority(ballots);
    const winners = ballots.filter((b) => b.verdict === verdict);
    const split = winners.length < 2;
    const best = [...winners].sort((a, b) => b.confidence - a.confidence)[0];
    const f = c.failure;

    return {
      verdict,
      votes: ballots.map((b) => ({ verdict: b.verdict, confidence: b.confidence })) as Judgement["votes"],
      confidence: split ? 0 : round2(winners.reduce((s, b) => s + b.confidence, 0) / winners.length),
      evidence: split ? `The votes disagreed: ${ballots.map((b) => `${b.verdict} (${b.reason})`).join("; ")}` : (best?.reason ?? ""),
      intent: {
        summary: c.units.map((u) => u.intent.summary ?? u.intent.signature).join(" / "),
        sources: [...new Set(c.units.flatMap((u) => u.intent.sources))],
      },
      testExpects: f.expected ?? f.message,
      expected: prediction.documented ? prediction.expected : `Not documented: ${prediction.expected}`,
      actual: f.actual ?? f.message,
      prediction,
      reasons: ballots.map((b) => b.reason) as Judgement["reasons"],
    };
  }
}

const round2 = (x: number) => Math.round(x * 100) / 100;
