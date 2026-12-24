/**
 * Pasted code often uses `export function …`. Coverage (nyc) only instruments files loaded
 * through require(), so ES-module files would show 0%. This rewrites the simple, common
 * export forms into CommonJS WITHOUT changing any line numbers, so coverage lines still
 * match what the user sees in the editor.
 *
 * Handled: export function / async function / class / const / let / var, export default,
 * export { a, b as c }, and imports of npm packages and Node modules (they become require()).
 * Files that `import` other project files are refused with a clear message: a pasted single
 * file has none next to it (use a Git repository instead).
 */
export class UnsupportedModuleError extends Error {
  override name = "UnsupportedModuleError";
}

export function looksLikeEsm(source: string): boolean {
  return /^\s*(export\s|import\s)/m.test(source);
}

const IMPORT = /^([ \t]*)import\s+(?:([\w$]+)\s*,?\s*)?(?:\*\s*as\s+([\w$]+)|(\{[^}]*\}))?\s*(?:from\s*)?(['"])([^'"\n]+)\5[ \t]*;?/gm;

/** `import x, { a as b } from "pkg"` → require(), keeping every line break so no line moves. */
function importsToRequire(source: string): string {
  return source.replace(IMPORT, (whole, pad: string, def: string | undefined, star: string | undefined, named: string | undefined, _q, spec: string) => {
    if (/^[./]/.test(spec)) return whole;
    const load = `require(${JSON.stringify(spec)})`;
    const parts = [
      ...(def ? [`${def} = ((m) => (m && (m.__esModule || m[Symbol.toStringTag] === "Module") && "default" in m ? m.default : m))(${load})`] : []),
      ...(star ? [`${star} = ${load}`] : []),
      ...(named ? [`${named.replace(/\s*\n\s*/g, " ").replace(/([\w$]+)\s+as\s+([\w$]+)/g, "$1: $2")} = ${load}`] : []),
    ];
    const lines = "\n".repeat(whole.split("\n").length - 1);
    return `${pad}${parts.length > 0 ? `const ${parts.join(", ")}` : load};${lines}`;
  });
}

export function toCommonJs(original: string): string {
  if (!looksLikeEsm(original)) return original;
  const source = importsToRequire(original);
  if (/^\s*import\s/m.test(source)) {
    throw new UnsupportedModuleError("This file imports other files of its project. Pasted code can only import npm packages; to test a file that needs its project, use a Git repository.");
  }
  const exported: string[] = [];
  let defaultExport: string | null = null;
  const lines = source.split("\n").map((line) => {
    let m: RegExpExecArray | null;
    if ((m = /^(\s*)export\s+default\s+(async\s+function|function|class)\s*([A-Za-z_$][\w$]*)?/.exec(line))) {
      const name = m[3] ?? "__default";
      defaultExport = name;
      return line.replace(/export\s+default\s+(async\s+function|function|class)\s*([A-Za-z_$][\w$]*)?/, `${m[2]} ${name}`);
    }
    if ((m = /^(\s*)export\s+default\s+/.exec(line))) {
      defaultExport = "__default";
      return line.replace(/export\s+default\s+/, "const __default = ");
    }
    if ((m = /^(\s*)export\s+(async\s+function\*?|function\*?|class)\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      exported.push(m[3]!);
      return line.replace(/export\s+/, "");
    }
    if ((m = /^(\s*)export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      exported.push(m[3]!);
      return line.replace(/export\s+/, "");
    }
    if ((m = /^(\s*)export\s*\{([^}]*)\}\s*;?\s*$/.exec(line))) {
      for (const part of m[2]!.split(",").map((p) => p.trim()).filter(Boolean)) {
        const [local, as] = part.split(/\s+as\s+/);
        exported.push(as ? `${as}:${local}` : local!);
      }
      return "";
    }
    return line;
  });
  // Append the exports on the LAST line, so no line above moves.
  const assignments = exported.map((e) => {
    const [name, local] = e.includes(":") ? e.split(":") : [e, e];
    return `module.exports.${name} = ${local};`;
  });
  if (defaultExport) assignments.push(`module.exports.default = ${defaultExport};`);
  const lastIndex = lines.length - 1;
  lines[lastIndex] = `${lines[lastIndex]}${lines[lastIndex]!.trim() ? " " : ""}${assignments.join(" ")}`;
  return lines.join("\n");
}
