/**
 * A recorded sample run, made of the exact events the real engine will send.
 * Used in mock mode (NEXT_PUBLIC_DATA=mock) and by the Playwright tests.
 *
 * Story: pricing.js, 3 rounds.
 * - "rejects a negative discount" finds a real code bug (no check for pct < 0)
 * - "rounds to 2 decimals" is a test bug: the test expected the wrong value, then it is repaired
 * - "cart with a non-number quantity" is unsure: the docs don't say what should happen
 * - fault localization (Ochiai) ranks the lines behind the code bug
 *
 * Coverage numbers are computed from the line sets below, not invented:
 * executable lines are 9, 10, 18, 23, 24; branches are the checks on lines 9 and 23.
 * Written in TypeScript (not JSON) so the compiler checks every event against the contract.
 */
import { ochiai, type RunEvent, type TestResult } from "@testingtool/core";

export const SAMPLE_FILE_NAME = "pricing.js";

export const SAMPLE_CODE = `/**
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

/**
 * Total of a cart: the sum of price × qty for each line.
 * @param {{ price: number, qty: number }[]} items
 */
export function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

/** Format a price for display: 1234.5 → "₹1234.50", -5 → "-₹5.00". */
export function formatPrice(amount) {
  if (amount < 0) return "-₹" + (-amount).toFixed(2);
  return "₹" + amount.toFixed(2);
}
`;

// Removes the envelope fields from each member of the union (a plain Omit would merge the union).
type Body<E> = E extends RunEvent ? Omit<E, "runId" | "seq" | "at"> : never;

const RUN_ID = "sample";
const T0 = Date.parse("2026-12-12T10:00:00.000Z");

function record(steps: Array<[delayMs: number, body: Body<RunEvent>]>): RunEvent[] {
  let clock = 0;
  return steps.map(([delay, body], i) => {
    clock += delay;
    return { ...body, runId: RUN_ID, seq: i + 1, at: new Date(T0 + clock).toISOString() } as RunEvent;
  });
}

const test = (id: string, name: string, code: string) => ({ id, name, kind: "unit" as const, code });
const pass = (testId: string, coveredLines: number[]): TestResult => ({ testId, outcome: "passed", durationMs: 1, coveredLines });

// Round 1 results, also the input to fault localization.
const R1: TestResult[] = [
  pass("t1", [9, 10]),
  pass("t2", [9]),
  {
    testId: "t3",
    outcome: "failed",
    message: "expected [Function] to throw RangeError, but it returned 105",
    stack: "AssertionError: expected [Function] to throw RangeError\n    at tests/pricing.test.js:12:46",
    assertion: { expected: "throws RangeError", actual: "returns 105" },
    durationMs: 2,
    coveredLines: [9, 10],
  },
  {
    testId: "t4",
    outcome: "failed",
    message: "expected 33.33 to be 33.34",
    stack: "AssertionError: expected 33.33 to be 33.34\n    at tests/pricing.test.js:15:46",
    assertion: { expected: "33.34", actual: "33.33" },
    durationMs: 1,
    coveredLines: [9, 10],
  },
  pass("t5", [18]),
];

/**
 * Ochiai over round 1: failing = the code-bug test (t3); passing = t1, t2, t5 and the
 * repaired t4. Computed by the same function the engine will use.
 */
const LOCALIZATION = ochiai([
  { failed: true, coveredLines: [9, 10] }, //  t3, code bug
  { failed: false, coveredLines: [9, 10] }, // t1
  { failed: false, coveredLines: [9] }, //     t2
  { failed: false, coveredLines: [9, 10] }, // t4 after its repair
  { failed: false, coveredLines: [18] }, //    t5
]);

export const SAMPLE_RUN: RunEvent[] = record([
  [0, { type: "run.started", input: { kind: "paste", fileName: SAMPLE_FILE_NAME }, settings: { coverageTarget: 90, maxRounds: 6, testKinds: ["unit"] }, model: "gemini-flash-lite (recorded)" }],

  // ── Round 1 ──
  [300, { type: "step.started", round: 1, step: "analyze" }],
  [900, { type: "step.finished", round: 1, step: "analyze", durationMs: 900 }],
  [100, { type: "step.started", round: 1, step: "generate" }],
  [2600, {
    type: "tests.generated",
    round: 1,
    tests: [
      test("t1", "applies a 10% discount", "expect(applyDiscount(200, 10)).toBe(180);"),
      test("t2", "rejects a discount over 100", "expect(() => applyDiscount(100, 120)).toThrow(RangeError);"),
      test("t3", "rejects a negative discount", "expect(() => applyDiscount(100, -5)).toThrow(RangeError);"),
      test("t4", "rounds to 2 decimals", "expect(applyDiscount(100, 66.666)).toBe(33.34);"),
      test("t5", "sums price × qty across lines", "expect(cartTotal([{ price: 10, qty: 2 }, { price: 5, qty: 1 }])).toBe(25);"),
    ],
  }],
  [50, { type: "step.finished", round: 1, step: "generate", durationMs: 2650 }],
  [100, { type: "step.started", round: 1, step: "execute" }],
  [1800, { type: "tests.executed", round: 1, results: R1 }],
  [50, { type: "step.finished", round: 1, step: "execute", durationMs: 1850 }],
  [100, { type: "step.started", round: 1, step: "oracle" }],
  [3200, {
    type: "verdict",
    round: 1,
    testId: "t3",
    verdict: "code-bug",
    votes: [
      { verdict: "code-bug", confidence: 0.9 },
      { verdict: "code-bug", confidence: 0.74 },
      { verdict: "test-bug", confidence: 0.55 },
    ],
    confidence: 0.82,
    evidence: "The JSDoc says applyDiscount throws RangeError when pct is outside 0–100. The code only checks pct > 100, so a negative discount raises the price to 105.",
    intent: { summary: "pct must be between 0 and 100; anything outside throws RangeError", sources: ["jsdoc", "signature"] },
    testExpects: "throws RangeError",
    expected: "throws RangeError",
    actual: "returns 105",
  }],
  [2100, {
    type: "verdict",
    round: 1,
    testId: "t4",
    verdict: "test-bug",
    votes: [
      { verdict: "test-bug", confidence: 0.88 },
      { verdict: "test-bug", confidence: 0.8 },
      { verdict: "test-bug", confidence: 0.7 },
    ],
    confidence: 0.79,
    evidence: "100 × (1 − 0.66666) = 33.334, which rounds to 33.33 at 2 decimals, as the JSDoc promises. The test expected 33.34.",
    intent: { summary: "the result is rounded to 2 decimals", sources: ["jsdoc"] },
    testExpects: "33.34",
    expected: "33.33",
    actual: "33.33",
  }],
  [1400, {
    type: "repair",
    round: 1,
    testId: "t4",
    attempt: 1,
    outcome: "fixed",
    before: "expect(applyDiscount(100, 66.666)).toBe(33.34);",
    after: "expect(applyDiscount(100, 66.666)).toBe(33.33);",
  }],
  [300, { type: "localization", round: 1, testIds: ["t3"], method: "ochiai", suspicious: LOCALIZATION }],
  [50, { type: "step.finished", round: 1, step: "oracle", durationMs: 7050 }],
  [100, { type: "step.started", round: 1, step: "measure" }],
  // lines 9, 10, 18 of 5 ran (60%); branches: both sides of line 9 (2 of 4, 50%)
  [1200, { type: "coverage", round: 1, coverage: { line: 60, branch: 50 }, coveredLines: [9, 10, 18], partialLines: [], uncoveredLines: [23, 24] }],
  [50, { type: "step.finished", round: 1, step: "measure", durationMs: 1250 }],
  [100, { type: "step.started", round: 1, step: "decide" }],
  [200, { type: "budget", calls: 6, inputTokens: 34800, outputTokens: 8900, dailyCallsRemaining: 494 }],
  [50, { type: "step.finished", round: 1, step: "decide", durationMs: 250 }],

  // ── Round 2: aimed at lines 23–24 ──
  [200, { type: "step.started", round: 2, step: "analyze" }],
  [400, { type: "step.finished", round: 2, step: "analyze", durationMs: 400 }],
  [100, { type: "step.started", round: 2, step: "generate" }],
  [2400, {
    type: "tests.generated",
    round: 2,
    tests: [
      test("t6", "formats a price with the rupee sign", 'expect(formatPrice(1234.5)).toBe("₹1234.50");'),
      test("t7", "an empty cart totals 0", "expect(cartTotal([])).toBe(0);"),
      test("t8", "cart with a non-number quantity", 'expect(() => cartTotal([{ price: 10, qty: "two" }])).toThrow(TypeError);'),
    ],
  }],
  [50, { type: "step.finished", round: 2, step: "generate", durationMs: 2450 }],
  [100, { type: "step.started", round: 2, step: "execute" }],
  [1500, {
    type: "tests.executed",
    round: 2,
    results: [
      pass("t6", [23, 24]),
      pass("t7", [18]),
      {
        testId: "t8",
        outcome: "failed",
        message: "expected [Function] to throw TypeError, but it returned NaN",
        stack: "AssertionError: expected [Function] to throw TypeError\n    at tests/pricing.test.js:24:58",
        assertion: { expected: "throws TypeError", actual: "returns NaN" },
        durationMs: 1,
        coveredLines: [18],
      },
    ],
  }],
  [50, { type: "step.finished", round: 2, step: "execute", durationMs: 1550 }],
  [100, { type: "step.started", round: 2, step: "oracle" }],
  [3000, {
    type: "verdict",
    round: 2,
    testId: "t8",
    verdict: "unsure",
    votes: [
      { verdict: "code-bug", confidence: 0.5 },
      { verdict: "test-bug", confidence: 0.45 },
      { verdict: "unsure", confidence: 0.6 },
    ],
    confidence: 0.52,
    evidence: "The docs say qty is a number but not what happens when it isn't. Returning NaN and throwing TypeError are both defensible.",
    intent: { summary: "items have numeric price and qty; behaviour for other types is not specified", sources: ["jsdoc"] },
    testExpects: "throws TypeError",
    expected: "not specified",
    actual: "returns NaN",
  }],
  [50, { type: "step.finished", round: 2, step: "oracle", durationMs: 3050 }],
  [100, { type: "step.started", round: 2, step: "measure" }],
  // all 5 lines ran (100%); line 23's negative branch still never did (3 of 4 branches, 75%)
  [1100, { type: "coverage", round: 2, coverage: { line: 100, branch: 75 }, coveredLines: [9, 10, 18, 24], partialLines: [23], uncoveredLines: [] }],
  [50, { type: "step.finished", round: 2, step: "measure", durationMs: 1150 }],
  [100, { type: "step.started", round: 2, step: "decide" }],
  [200, { type: "budget", calls: 11, inputTokens: 66100, outputTokens: 16700, dailyCallsRemaining: 489 }],
  [50, { type: "step.finished", round: 2, step: "decide", durationMs: 250 }],

  // ── Round 3: aimed at the missed branch on line 23 ──
  [200, { type: "step.started", round: 3, step: "analyze" }],
  [400, { type: "step.finished", round: 3, step: "analyze", durationMs: 400 }],
  [100, { type: "step.started", round: 3, step: "generate" }],
  [2200, {
    type: "tests.generated",
    round: 3,
    tests: [
      test("t9", "a 0% discount keeps the price", "expect(applyDiscount(80, 0)).toBe(80);"),
      test("t10", "a 100% discount makes it free", "expect(applyDiscount(80, 100)).toBe(0);"),
      test("t11", "formats a negative price", 'expect(formatPrice(-5)).toBe("-₹5.00");'),
    ],
  }],
  [50, { type: "step.finished", round: 3, step: "generate", durationMs: 2250 }],
  [100, { type: "step.started", round: 3, step: "execute" }],
  [1400, { type: "tests.executed", round: 3, results: [pass("t9", [9, 10]), pass("t10", [9, 10]), pass("t11", [23])] }],
  [50, { type: "step.finished", round: 3, step: "execute", durationMs: 1450 }],
  [100, { type: "step.started", round: 3, step: "oracle" }],
  [100, { type: "step.finished", round: 3, step: "oracle", durationMs: 100 }],
  [100, { type: "step.started", round: 3, step: "measure" }],
  [1000, { type: "coverage", round: 3, coverage: { line: 100, branch: 100 }, coveredLines: [9, 10, 18, 23, 24], partialLines: [], uncoveredLines: [] }],
  [50, { type: "step.finished", round: 3, step: "measure", durationMs: 1050 }],
  [100, { type: "step.started", round: 3, step: "decide" }],
  [200, { type: "budget", calls: 13, inputTokens: 79400, outputTokens: 19600, dailyCallsRemaining: 487 }],
  [50, { type: "step.finished", round: 3, step: "decide", durationMs: 250 }],
  [100, { type: "run.stopped", reason: "coverage-target", rounds: 3, finalCoverage: { line: 100, branch: 100 } }],
]);
