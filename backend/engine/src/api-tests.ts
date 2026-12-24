/**
 * API tests (docs/ARCHITECTURE.md §5): when they apply, and what pasted code needs installed.
 */
import { builtinModules } from "node:module";
import { analyzeFile } from "@testingtool/analyzer";
import type { RunSettings, Unit } from "@testingtool/core";

/** Installed in the sandbox next to Mocha when a run writes API tests. */
export const API_TEST_TOOLS = ["supertest@7"];

const USES_EXPRESS = /(?:\brequire\s*\(\s*|\bfrom\s*)['"]express['"]/;

/** The routes to write API tests for: the run asks for API tests and the file defines Express routes. */
export function apiRoutes(source: string, units: readonly Unit[], settings: Pick<RunSettings, "testKinds">): Unit[] {
  if (!settings.testKinds.includes("api") || !USES_EXPRESS.test(source)) return [];
  return units.filter((u) => u.kind === "route");
}

/** The extra tools a run needs in its sandbox. */
export function apiTools(fileName: string, source: string, settings: Pick<RunSettings, "testKinds">): string[] {
  return apiRoutes(source, analyzeFile(fileName, source), settings).length > 0 ? API_TEST_TOOLS : [];
}

const BUILTIN = new Set(builtinModules);
const PACKAGE_NAME = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;

/** The npm packages a pasted file loads, e.g. ["express"]: never Node's own modules or relative files. */
export function pastedPackages(source: string): string[] {
  const out = new Set<string>();
  for (const m of source.matchAll(/(?:\brequire\s*\(\s*|\bfrom\s*|^\s*import\s*)['"]([^'"]+)['"]/gm)) {
    const spec = m[1]!;
    if (spec.startsWith("node:") || BUILTIN.has(spec.split("/")[0]!)) continue;
    const name = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
    if (PACKAGE_NAME.test(name)) out.add(name);
  }
  return [...out].sort();
}
