import { describe, expect, it } from "vitest";
import { ochiai, rankOfFirst } from "./index.ts";

describe("ochiai", () => {
  it("matches a hand-computed example", () => {
    // 1 failing test runs lines 9 and 10; passing tests run 9+10, and 9 only.
    // line 10: 1 / sqrt(1 × (1 + 1)) = 0.707   line 9: 1 / sqrt(1 × (1 + 2)) = 0.577
    const ranking = ochiai([
      { failed: true, coveredLines: [9, 10] },
      { failed: false, coveredLines: [9, 10] },
      { failed: false, coveredLines: [9] },
      { failed: false, coveredLines: [18] },
    ]);
    expect(ranking).toEqual([
      { line: 10, score: 0.707 },
      { line: 9, score: 0.577 },
    ]);
  });

  it("a line run only by failing tests scores 1", () => {
    expect(ochiai([{ failed: true, coveredLines: [5] }, { failed: false, coveredLines: [6] }])).toEqual([{ line: 5, score: 1 }]);
  });

  it("breaks ties by line number and respects the limit", () => {
    const ranking = ochiai([{ failed: true, coveredLines: [7, 3, 5, 1, 9, 2] }], 3);
    expect(ranking.map((r) => r.line)).toEqual([1, 2, 3]);
  });

  it("with no failing tests there is nothing to rank", () => {
    expect(ochiai([{ failed: false, coveredLines: [1, 2] }])).toEqual([]);
  });

  it("counts a test that covers a line twice only once", () => {
    expect(ochiai([{ failed: true, coveredLines: [4, 4] }, { failed: false, coveredLines: [4] }])).toEqual([{ line: 4, score: 0.707 }]);
  });
});

describe("rankOfFirst", () => {
  const ranking = [
    { line: 10, score: 0.9 },
    { line: 9, score: 0.5 },
    { line: 12, score: 0.5 },
  ];
  it("finds the rank of the first faulty line", () => expect(rankOfFirst(ranking, [10])).toBe(1));
  it("counts ties pessimistically", () => expect(rankOfFirst(ranking, [9])).toBe(3));
  it("returns null when no faulty line is ranked", () => expect(rankOfFirst(ranking, [42])).toBeNull());
});
