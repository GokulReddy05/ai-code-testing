import type { IntentClause, Unit } from "@testingtool/core";
import type { ProjectContext } from "@testingtool/generator";

/** One failing test, with everything the oracle is allowed to know about it. */
export interface OracleCase {
  /** Path of the file under test, e.g. "pricing.js". */
  fileName: string;
  /** The units the test exercises. Only their `intent` is ever shown to the model, never `source`. */
  units: readonly Unit[];
  /** Names the test can reach through `mod`. */
  exportedNames: readonly string[];
  /** Documented promises of those units (from the analyzer's intentClauses). */
  clauses: readonly IntentClause[];
  test: { name: string; body: string };
  failure: { message: string; expected?: string; actual?: string };
  /** Project mode: the test may also use `pkg` and dev tools. */
  project?: ProjectContext;
}
