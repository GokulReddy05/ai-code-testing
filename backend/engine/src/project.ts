import { readFileSync } from "node:fs";
import path from "node:path";
import type { ProjectContext } from "@testingtool/generator";

/** Test runners, coverage and lint tools: generated tests never need them. */
const NOT_FOR_TESTS = /^(mocha|nyc|istanbul|c8|eslint.*|jshint|jscs|@types\/.*|typescript|ts-node)$/;

/** Project mode: the package's name and the installed dev tools a generated test may require(). */
export function projectContext(dir: string): ProjectContext {
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { name?: string; devDependencies?: Record<string, string> };
  return { name: pkg.name ?? path.basename(dir), tools: Object.keys(pkg.devDependencies ?? {}).filter((d) => !NOT_FOR_TESTS.test(d)).sort() };
}
