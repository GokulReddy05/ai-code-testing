import { describe, expect, it } from "vitest";
import { assertNever, EVENT_TYPES, isArbiterEvent, type ArbiterEvent } from "./index.ts";

const base = { runId: "run-1", at: "2026-12-12T10:00:00.000Z" };

/** A tiny run: one round, one code-bug verdict, then a stop. Every event must type-check. */
const sampleRun: ArbiterEvent[] = [
  {
    ...base,
    seq: 1,
    type: "run.started",
    input: { kind: "paste", fileName: "pricing.js" },
    settings: { coverageTarget: 90, maxRounds: 6, testKinds: ["unit"] },
    model: "gemini-flash-lite-test",
  },
  { ...base, seq: 2, type: "step.started", round: 1, step: "generate" },
  {
    ...base,
    seq: 3,
    type: "tests.generated",
    round: 1,
    tests: [{ id: "t1", name: "rejects negative pct", kind: "unit", code: "expect(() => applyDiscount(100, -5)).toThrow(RangeError)" }],
  },
  { ...base, seq: 4, type: "step.finished", round: 1, step: "generate", durationMs: 2100 },
  { ...base, seq: 5, type: "tests.executed", round: 1, results: [{ testId: "t1", outcome: "failed", message: "expected to throw", durationMs: 4 }] },
  {
    ...base,
    seq: 6,
    type: "verdict",
    round: 1,
    testId: "t1",
    verdict: "code-bug",
    votes: [
      { verdict: "code-bug", confidence: 0.9 },
      { verdict: "code-bug", confidence: 0.74 },
      { verdict: "test-bug", confidence: 0.55 },
    ],
    confidence: 0.82,
    evidence: "JSDoc says @throws RangeError when pct < 0; the code has no bounds check.",
    intent: { summary: "pct must be 0–100; throws otherwise", sources: ["jsdoc", "signature"] },
    testExpects: "throws RangeError",
    expected: "throws RangeError",
    actual: "returns 105",
  },
  { ...base, seq: 7, type: "coverage", round: 1, coverage: { line: 84, branch: 71 }, uncoveredLines: [12, 13] },
  { ...base, seq: 8, type: "budget", calls: 6, inputTokens: 36000, outputTokens: 9000, dailyCallsRemaining: 494 },
  { ...base, seq: 9, type: "run.stopped", reason: "round-limit", rounds: 1, finalCoverage: { line: 84, branch: 71 } },
];

/** A UI-style reducer: the switch must handle every type, or assertNever stops compilation. */
function describeEvent(e: ArbiterEvent): string {
  switch (e.type) {
    case "run.started": return `started ${e.input.kind}`;
    case "step.started": return `round ${e.round}: ${e.step}`;
    case "step.finished": return `${e.step} took ${e.durationMs}ms`;
    case "tests.generated": return `${e.tests.length} tests written`;
    case "tests.executed": return `${e.results.filter((r) => r.outcome !== "passed").length} failed`;
    case "verdict": return `${e.testId}: ${e.verdict}`;
    case "repair": return `repair ${e.attempt}: ${e.outcome}`;
    case "coverage": return `${e.coverage.line}% lines`;
    case "budget": return `${e.calls} calls`;
    case "run.stopped": return `stopped: ${e.reason}`;
    case "run.failed": return `failed: ${e.message}`;
    default: return assertNever(e);
  }
}

describe("event contract", () => {
  it("every event in a sample run is recognised and described", () => {
    for (const e of sampleRun) {
      expect(isArbiterEvent(JSON.parse(JSON.stringify(e)))).toBe(true);
    }
    expect(sampleRun.map(describeEvent)).toContain("t1: code-bug");
    expect(describeEvent(sampleRun.at(-1)!)).toBe("stopped: round-limit");
  });

  it("sequence numbers increase in send order", () => {
    const seqs = sampleRun.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("rejects data that is not an Arbiter event", () => {
    expect(isArbiterEvent(null)).toBe(false);
    expect(isArbiterEvent("verdict")).toBe(false);
    expect(isArbiterEvent({ ...base, seq: 1, type: "made.up" })).toBe(false);
    expect(isArbiterEvent({ type: "verdict", seq: 1, at: base.at })).toBe(false); // no runId
  });

  it("lists all 11 event types", () => {
    expect(EVENT_TYPES).toHaveLength(11);
  });
});
