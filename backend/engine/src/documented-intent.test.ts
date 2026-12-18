import { analyzeFile } from "@testingtool/analyzer";
import { expect, it } from "vitest";
import { documentedIntent } from "./engine.ts";

it("the repairer is told every documented promise, and never the function body", () => {
  const source = `/**
 * Apply a discount.
 * @param {number} pct Percent, from 0 to 100.
 * @returns {number} The new price.
 * @throws {RangeError} If pct is outside 0-100.
 */
export function applyDiscount(price, pct) { return price - SECRET_BODY * pct; }`;
  const text = documentedIntent(analyzeFile("p.js", source)[0]!.intent);
  expect(text).toContain("Apply a discount.");
  expect(text).toContain("pct: Percent, from 0 to 100.");
  expect(text).toContain("The new price.");
  expect(text).toContain("throws RangeError: If pct is outside 0-100.");
  expect(text).not.toContain("SECRET_BODY");
});
