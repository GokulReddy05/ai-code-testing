import { describe, expect, it } from "vitest";
import { assertNever, EVENT_TYPES, isRunEvent, type RunEvent } from "./index.ts";

const base = { runId: "run-1", at: "2026-12-12T10:00:00.000Z" };

/** A tiny run: one round, one possible bug, then a stop. Every event must type-check. */
const sampleRun: RunEvent[] = [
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
  { ...base, seq: 6, type: "repair", round: 1, testId: "t1", attempt: 2, outcome: "possible-bug" },
  { ...base, seq: 7, type: "coverage", round: 1, coverage: { line: 84, branch: 71 }, uncoveredLines: [12, 13] },
  { ...base, seq: 8, type: "budget", calls: 6, inputTokens: 36000, outputTokens: 9000, dailyCallsRemaining: 494 },
  { ...base, seq: 9, type: "run.stopped", reason: "round-limit", rounds: 1, finalCoverage: { line: 84, branch: 71 } },
];

/** A UI-style reducer: the switch must handle every type, or assertNever stops compilation. */
function describeEvent(e: RunEvent): string {
  switch (e.type) {
    case "run.started": return `started ${e.input.kind}`;
    case "step.started": return `round ${e.round}: ${e.step}`;
    case "step.finished": return `${e.step} took ${e.durationMs}ms`;
    case "tests.generated": return `${e.tests.length} tests written`;
    case "tests.executed": return `${e.results.filter((r) => r.outcome !== "passed").length} failed`;
    case "repair": return `repair ${e.attempt}: ${e.outcome}`;
    case "coverage": return `${e.coverage.line}% lines`;
    case "localization": return `suspect line ${e.suspicious[0]?.line ?? "none"}`;
    case "budget": return `${e.calls} calls`;
    case "run.stopped": return `stopped: ${e.reason}`;
    case "run.failed": return `failed: ${e.message}`;
    default: return assertNever(e);
  }
}

describe("event contract", () => {
  it("every event in a sample run is recognised and described", () => {
    for (const e of sampleRun) {
      expect(isRunEvent(JSON.parse(JSON.stringify(e)))).toBe(true);
    }
    expect(sampleRun.map(describeEvent)).toContain("repair 2: possible-bug");
    expect(describeEvent(sampleRun.at(-1)!)).toBe("stopped: round-limit");
  });

  it("sequence numbers increase in send order", () => {
    const seqs = sampleRun.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("rejects data that is not a TestingTool event", () => {
    expect(isRunEvent(null)).toBe(false);
    expect(isRunEvent("repair")).toBe(false);
    expect(isRunEvent({ ...base, seq: 1, type: "made.up" })).toBe(false);
    expect(isRunEvent({ type: "repair", seq: 1, at: base.at })).toBe(false); // no runId
  });

  it("lists all 11 event types", () => {
    expect(EVENT_TYPES).toHaveLength(11);
  });

  it("accepts the localization event and the new optional fields", () => {
    const loc: RunEvent = { ...base, seq: 10, type: "localization", round: 1, testIds: ["t1"], method: "ochiai", suspicious: [{ line: 10, score: 0.707 }] };
    expect(isRunEvent(loc)).toBe(true);
    expect(describeEvent(loc)).toBe("suspect line 10");
  });
});
