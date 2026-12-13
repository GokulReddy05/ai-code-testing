/**
 * Boundary-value analysis on documented promises (no AI, pattern rules only).
 *
 * A single promise can hide two boundaries: "throws RangeError if pct is outside 0–100"
 * is really "throws when pct < 0" AND "throws when pct > 100". If it stays one checklist
 * item, a test of just one side ticks it off and the other side (where a bug may hide)
 * is never tried. So each range in a promise becomes one checklist item per boundary.
 *
 * - error promises (@throws) with "outside A–B", "not between A and B", "less than A",
 *   "greater than B", "negative": one item per INVALID side (below A, above B)
 * - parameter promises with "from A to B", "between A and B", "A–B", "A or more",
 *   "at least A", "at most B", "B or less": one item per LIMIT (exactly A, exactly B),
 *   because behaviour beyond a limit is only defined if an error promise says so
 */
const NUM = String.raw`(-?\d+(?:\.\d+)?)`;
const SEP = String.raw`\s*(?:–|—|-|to|\.\.)\s*`;

export interface Boundary {
  /** Short id suffix, e.g. "below-0", "at-100". */
  key: string;
  /** Plain words, e.g. "pct is below 0". */
  text: string;
}

function subject(text: string, params: readonly string[], fallback: string): string {
  return params.find((p) => new RegExp(`\\b${p.replace(/[$]/g, "\\$")}\\b`).test(text)) ?? fallback;
}

/** Invalid sides named by an error promise. */
export function errorBoundaries(text: string, params: readonly string[]): Boundary[] {
  const who = subject(text, params, "the input");
  const out: Boundary[] = [];
  const outside = new RegExp(String.raw`(?:outside(?:\s+of)?(?:\s+the\s+range)?|not\s+(?:in|within)(?:\s+the\s+range)?)\s+(?:of\s+)?(?:\[)?${NUM}${SEP}${NUM}`, "i").exec(text);
  const notBetween = new RegExp(String.raw`not\s+between\s+${NUM}\s+and\s+${NUM}`, "i").exec(text);
  const range = outside ?? notBetween;
  if (range) {
    out.push({ key: `below-${range[1]}`, text: `${who} is below ${range[1]}` }, { key: `above-${range[2]}`, text: `${who} is above ${range[2]}` });
    return out;
  }
  const less = new RegExp(String.raw`(?:less\s+than|below|under|smaller\s+than|<)\s*${NUM}`, "i").exec(text);
  if (less) out.push({ key: `below-${less[1]}`, text: `${who} is below ${less[1]}` });
  const greater = new RegExp(String.raw`(?:greater\s+than|more\s+than|above|over|exceeds?|>)\s*${NUM}`, "i").exec(text);
  if (greater) out.push({ key: `above-${greater[1]}`, text: `${who} is above ${greater[1]}` });
  if (out.length === 0 && /\bnegative\b/i.test(text)) out.push({ key: "below-0", text: `${who} is negative` });
  return out;
}

/** Limits named by a parameter promise. */
export function limitBoundaries(text: string, param: string): Boundary[] {
  const between = new RegExp(String.raw`between\s+${NUM}\s+and\s+${NUM}`, "i").exec(text);
  const span = between ?? new RegExp(String.raw`(?:from\s+)?${NUM}${SEP}${NUM}`, "i").exec(text);
  if (span && Number(span[1]) < Number(span[2])) {
    return [
      { key: `at-${span[1]}`, text: `${param} at its lower limit ${span[1]}` },
      { key: `at-${span[2]}`, text: `${param} at its upper limit ${span[2]}` },
    ];
  }
  const out: Boundary[] = [];
  const min = new RegExp(String.raw`${NUM}\s+or\s+(?:more|greater|above)|at\s+least\s+${NUM}|(?:>=|≥)\s*${NUM}`, "i").exec(text);
  if (min) {
    const v = min[1] ?? min[2] ?? min[3]!;
    out.push({ key: `at-${v}`, text: `${param} at its minimum ${v}` });
  }
  const max = new RegExp(String.raw`${NUM}\s+or\s+(?:less|fewer|below)|at\s+most\s+${NUM}|(?:<=|≤)\s*${NUM}`, "i").exec(text);
  if (max) {
    const v = max[1] ?? max[2] ?? max[3]!;
    out.push({ key: `at-${v}`, text: `${param} at its maximum ${v}` });
  }
  return out;
}
