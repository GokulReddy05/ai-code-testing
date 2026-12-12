/**
 * The fixed stop rules. The loop never stops because the AI "feels done", only because
 * one of these holds. Every stop is recorded, and the paper reports how often each one fired.
 */
import type { Coverage, StopReason } from "@testingtool/core";

export interface StopRuleSettings {
  coverageTarget: number; // percent, applies to line AND branch coverage
  /** When true, the coverage target only counts once EVERY documented promise is checked (intent = 100%). */
  requireIntent?: boolean;
  maxRounds: number;
  /** Stop when coverage gained less than `minGain` points for `plateauRounds` rounds in a row. */
  plateauRounds: number;
  minGain: number;
}

export const DEFAULT_STOP_RULES: Omit<StopRuleSettings, "coverageTarget" | "maxRounds"> = { plateauRounds: 2, minGain: 1 };

/** Coverage after each round (optionally with intent coverage, percent), oldest first. Returns why to stop now, or null to go on. */
export function decideStop(history: ReadonlyArray<Coverage & { intent?: number }>, s: StopRuleSettings): StopReason | null {
  const last = history.at(-1);
  if (!last) return null;
  const intentDone = !s.requireIntent || (last.intent ?? 100) >= 100;
  if (last.line >= s.coverageTarget && last.branch >= s.coverageTarget && intentDone) return "coverage-target";
  if (history.length >= s.plateauRounds + 1) {
    const recent = history.slice(-(s.plateauRounds + 1));
    const stuck = recent.slice(1).every((c, i) => {
      const prev = recent[i]!;
      const intentGain = s.requireIntent ? (c.intent ?? 0) - (prev.intent ?? 0) : 0;
      return Math.max(c.line - prev.line, c.branch - prev.branch, intentGain) < s.minGain;
    });
    if (stuck) return "plateau";
  }
  if (history.length >= s.maxRounds) return "round-limit";
  return null;
}
