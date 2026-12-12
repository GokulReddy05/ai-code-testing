/**
 * What the analyzer finds in the code under test.
 *
 * Every unit has two views that must never be mixed:
 * - `source`: the full code. Only the TEST WRITER sees it.
 * - `intent`: what the code is MEANT to do, built only from names, signature,
 *   JSDoc, leading comments, README and route docs. Never the body.
 *   The ORACLE sees only this, so it can't simply trust what the code does now.
 */
import type { IntentSource } from "./events.ts";

export type UnitKind = "function" | "method" | "route";

export interface ParamIntent {
  name: string;
  type?: string; //  from a TS annotation or a JSDoc {type}
  doc?: string; //   from the JSDoc @param text
  optional: boolean;
}

export interface IntentSpec {
  /** e.g. "applyDiscount(price: number, pct: number): number" */
  signature: string;
  /** The JSDoc description, if any. */
  summary?: string;
  params: ParamIntent[];
  returns?: { type?: string; doc?: string };
  throws: Array<{ type?: string; doc?: string }>;
  /** Other JSDoc tags kept as text, e.g. "@example …", "@private". */
  otherTags: string[];
  /** Plain comments directly above the unit (not inside it). */
  comments: string[];
  /** The README section that mentions this unit, if any. */
  readme?: string;
  route?: { method: string; path: string };
  sources: IntentSource[];
}

export interface Unit {
  /** Stable id: "<file>#<name>", e.g. "pricing.js#applyDiscount". */
  id: string;
  file: string;
  name: string;
  kind: UnitKind;
  exported: boolean;
  /** 1-based, inclusive. Used to aim new tests at uncovered lines. */
  startLine: number;
  endLine: number;
  source: string;
  intent: IntentSpec;
}

/**
 * One documented promise about a unit, e.g. "throws RangeError if pct is outside 0–100".
 * Intent coverage = the share of these promises that at least one test checks
 * (and that test must actually run the unit's code, see backend/engine).
 */
export interface IntentClause {
  /** Stable id: "<unit name>#<kind>[-<detail>]", e.g. "applyDiscount#throws-0". */
  id: string;
  unit: string;
  kind: "behaviour" | "param" | "returns" | "throws" | "comment" | "route";
  /** The promise in plain words, shown to the test writer and in reports. */
  text: string;
}
