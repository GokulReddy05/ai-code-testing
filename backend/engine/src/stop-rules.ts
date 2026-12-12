/**
 * The fixed stop rules. The loop never stops because the AI "feels done", only because
 * one of these holds. Every stop is recorded, and the paper reports how often each one fired.
 */
import type { Coverage, StopReason } from "@testingtool/core";

export interface StopRuleSettings {
  coverageTarget: number; // percent, applies to line AND branch coverage
  maxRounds: number;
  /** Stop when coverage gained less than `minGain` points for `plateauRounds` rounds in a row. */
  plateauRounds: number;
  minGain: number;
}

export const DEFAULT_STOP_RULES: Omit<StopRuleSettings, "coverageTarget" | "maxRounds"> = { plateauRounds: 2, minGain: 1 };

/** Coverage after each finished round, oldest first. Returns why to stop now, or null to go on. */
export function decideStop(history: readonly Coverage[], s: StopRuleSettings): StopReason | null {
  const last = history.at(-1);
  if (!last) return null;
  if (last.line >= s.coverageTarget && last.branch >= s.coverageTarget) return "coverage-target";
  if (history.length >= s.plateauRounds + 1) {
    const recent = history.slice(-(s.plateauRounds + 1));
    const stuck = recent.slice(1).every((c, i) => {
      const prev = recent[i]!;
      return Math.max(c.line - prev.line, c.branch - prev.branch) < s.minGain;
    });
    if (stuck) return "plateau";
  }
  if (history.length >= s.maxRounds) return "round-limit";
  return null;
}
