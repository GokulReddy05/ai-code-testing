import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyzeFile, intentClauses } from "@testingtool/analyzer";
import { Generator, type LlmClient, type LlmReply, type LlmRequest } from "@testingtool/generator";
import { afterEach, describe, expect, it } from "vitest";
import { majority, Oracle, parseBallot, type OracleCase } from "./index.ts";

// pricing.js with the planted bug: a negative discount is not rejected.
const PRICING = `/**
 * Apply a percentage discount to a price.
 * @param {number} price  Price in rupees, must be 0 or more.
 * @param {number} pct    Discount percent, from 0 to 100.
 * @returns {number} The discounted price, rounded to 2 decimals.
 * @throws {RangeError} If pct is outside 0–100.
 */
export function applyDiscount(price, pct) {
  if (pct > 100) throw new RangeError("pct must be 0–100");
  return Math.round(price * (1 - pct / 100) * 100) / 100;
}
`;
const units = analyzeFile("pricing.js", PRICING);
const bugCase: OracleCase = {
  fileName: "pricing.js",
  units,
  exportedNames: ["applyDiscount"],
  clauses: intentClauses(units),
  test: { name: "rejects a negative discount", body: "assert.throws(() => mod.applyDiscount(100, -10), RangeError);" },
  failure: { message: "Missing expected exception (RangeError).", actual: "returned 110" },
};

type B = { verdict: string; confidence: number; reason: string };
/** A fake Gemini: answers the prediction, then hands out the scripted ballots in order. Records every request. */
class FakeGemini implements LlmClient {
  readonly requests: LlmRequest[] = [];
  constructor(private readonly ballots: B[]) {}
  async complete(req: LlmRequest): Promise<LlmReply> {
    this.requests.push(req);
    const isPrediction = JSON.stringify(req.schema).includes('"documented"');
    const body = isPrediction ? { documented: true, expected: "throws RangeError", basis: "@throws RangeError if pct is outside 0–100" } : this.ballots.shift();
    return { text: JSON.stringify(body), inputTokens: 100, outputTokens: 20 };
  }
}

const dirs: string[] = [];
const cacheDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), "tt-oracle-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const code = (confidence: number, reason = "The docs say pct below 0 throws RangeError."): B => ({ verdict: "code-bug", confidence, reason });
const testBug = (confidence: number): B => ({ verdict: "test-bug", confidence, reason: "The test expects the wrong value." });
const unsure = (confidence: number): B => ({ verdict: "unsure", confidence, reason: "The docs do not say." });

function setup(ballots: B[], dir = cacheDir()) {
  const client = new FakeGemini(ballots);
  const generator = new Generator({ client, model: "fake-model", cacheDir: dir });
  return { client, generator, oracle: new Oracle(generator) };
}

describe("majority vote", () => {
  it("takes the verdict with 2 or 3 votes, and calls a 1-1-1 split unsure", () => {
    expect(majority([{ verdict: "code-bug" }, { verdict: "code-bug" }, { verdict: "test-bug" }])).toBe("code-bug");
    expect(majority([{ verdict: "test-bug" }, { verdict: "test-bug" }, { verdict: "test-bug" }])).toBe("test-bug");
    expect(majority([{ verdict: "unsure" }, { verdict: "unsure" }, { verdict: "code-bug" }])).toBe("unsure");
    expect(majority([{ verdict: "code-bug" }, { verdict: "test-bug" }, { verdict: "unsure" }])).toBe("unsure");
  });
});

describe("Oracle.judge", () => {
  it("is BLIND: no prompt ever contains the function body", async () => {
    const { client, oracle } = setup([code(0.9), code(0.8), testBug(0.6)]);
    await oracle.judge(bugCase);
    expect(client.requests).toHaveLength(4);
    const body = units.find((u) => u.name === "applyDiscount")!.source;
    for (const r of client.requests) {
      const seen = r.system + r.input;
      expect(seen).not.toContain("Math.round(price");
      expect(seen).not.toContain("pct > 100");
      expect(seen).not.toContain(body);
      // ...but it does see the documented intent and the promises.
      expect(seen).toContain("If pct is outside 0–100");
    }
  });

  it("predicts at temperature 0, then takes 3 votes at 0.7, each with its own seed", async () => {
    const { client, oracle } = setup([code(0.9), code(0.8), testBug(0.6)]);
    await oracle.judge(bugCase);
    const [predict, ...votes] = client.requests;
    expect(predict!.temperature).toBe(0);
    expect(votes.map((v) => v.temperature)).toEqual([0.7, 0.7, 0.7]);
    expect(new Set(votes.map((v) => v.seed)).size).toBe(3);
    // the prediction reaches the voters
    expect(votes[0]!.input).toContain("documented outcome: throws RangeError");
  });

  it("reports a 2-1 code-bug majority with the winners' average confidence and the strongest reason", async () => {
    const { oracle } = setup([code(0.9, "Strongest reason."), testBug(0.6), code(0.7, "Weaker reason.")]);
    const j = await oracle.judge(bugCase);
    expect(j.verdict).toBe("code-bug");
    expect(j.votes).toEqual([
      { verdict: "code-bug", confidence: 0.9 },
      { verdict: "test-bug", confidence: 0.6 },
      { verdict: "code-bug", confidence: 0.7 },
    ]);
    expect(j.confidence).toBe(0.8);
    expect(j.evidence).toBe("Strongest reason.");
    expect(j.expected).toBe("throws RangeError");
    expect(j.actual).toBe("returned 110");
    expect(j.intent.sources).toContain("jsdoc");
  });

  it("calls a 1-1-1 split unsure, with confidence 0 and every voter's reason", async () => {
    const { oracle } = setup([code(0.9), testBug(0.8), unsure(0.5)]);
    const j = await oracle.judge(bugCase);
    expect(j.verdict).toBe("unsure");
    expect(j.confidence).toBe(0);
    expect(j.evidence).toMatch(/^The votes disagreed: code-bug .*test-bug .*unsure/);
  });

  it("costs 0 calls the second time (each vote is cached separately)", async () => {
    const dir = cacheDir();
    const first = setup([code(0.9), testBug(0.8), code(0.7)], dir);
    const a = await first.oracle.judge(bugCase);
    const again = setup([], dir);
    const b = await again.oracle.judge(bugCase);
    expect(again.client.requests).toHaveLength(0);
    expect(again.generator.usage.cachedCalls).toBe(4);
    expect(b.votes).toEqual(a.votes);
  });

  it("records its prompts in the run manifest", () => {
    const { generator } = setup([]);
    const m = generator.manifest();
    expect(m.prompts["predict-expected"]).toMatch(/^[0-9a-f]{16}$/);
    expect(m.prompts["oracle-vote"]).toMatch(/^[0-9a-f]{16}$/);
    expect(m.settings["oracle-vote"].temperature).toBe(0.7);
  });
});

describe("parseBallot", () => {
  it("clamps confidence to 0–1 and rejects unknown verdicts", () => {
    expect(parseBallot({ verdict: "code-bug", confidence: 1.4, reason: "x" }).confidence).toBe(1);
    expect(() => parseBallot({ verdict: "maybe", confidence: 0.5, reason: "x" })).toThrow();
  });
});
