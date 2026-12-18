import { readFileSync } from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import type { Fakeable, ProjectContext } from "@testingtool/generator";

/** Test runners, coverage and lint tools: generated tests never need them. */
const NOT_FOR_TESTS = /^(mocha|nyc|istanbul|c8|eslint.*|jshint|jscs|@types\/.*|typescript|ts-node)$/;

/** Project mode: the package's name and the installed dev tools a generated test may require(). */
export function projectContext(dir: string): ProjectContext {
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { name?: string; devDependencies?: Record<string, string> };
  return { name: pkg.name ?? path.basename(dir), tools: Object.keys(pkg.devDependencies ?? {}).filter((d) => !NOT_FOR_TESTS.test(d)).sort() };
}

const BUILTIN = new Set(builtinModules);

/**
 * The modules a file imports that a test may replace with a fake (docs/ARCHITECTURE.md): its own
 * project modules and packages, never Node's built-ins. `require("x")` is replaced whole; an
 * `import { a, b } from "x"` by name. `import * as x` is left out (its names are unknown).
 */
export function fakeableImports(source: string): Fakeable[] {
  const out = new Map<string, Fakeable>();
  const keep = (spec: string) => !spec.startsWith("node:") && !BUILTIN.has(spec) && !BUILTIN.has(spec.split("/")[0]!);
  for (const m of source.matchAll(/\bimport\s+([\w$]+\s*,?\s*)?(\{[^}]*\})?\s*from\s*['"]([^'"]+)['"]/g)) {
    const spec = m[3]!;
    if (!keep(spec)) continue;
    const names = new Set(out.get(spec)?.names ?? []);
    if (m[1]?.trim()) names.add("default");
    for (const part of (m[2] ?? "").replace(/[{}]/g, "").split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0]!.trim();
      if (/^[\w$]+$/.test(name)) names.add(name);
    }
    if (names.size > 0) out.set(spec, { spec, kind: "esm", names: [...names] });
  }
  for (const m of source.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (keep(m[1]!) && !out.has(m[1]!)) out.set(m[1]!, { spec: m[1]!, kind: "cjs" });
  }
  return [...out.values()];
}
