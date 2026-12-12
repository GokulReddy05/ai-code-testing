/**
 * Pasted code often uses `export function …`. Coverage (nyc) only instruments files loaded
 * through require(), so ES-module files would show 0%. This rewrites the simple, common
 * export forms into CommonJS WITHOUT changing any line numbers, so coverage lines still
 * match what the user sees in the editor.
 *
 * Handled: export function / async function / class / const / let / var, export default,
 * export { a, b as c }. Files that `import` other modules are refused with a clear message:
 * a pasted single file has no other modules to import (use a Git repository instead).
 */
export class UnsupportedModuleError extends Error {
  override name = "UnsupportedModuleError";
}

export function looksLikeEsm(source: string): boolean {
  return /^\s*(export\s|import\s)/m.test(source);
}

export function toCommonJs(source: string): string {
  if (!looksLikeEsm(source)) return source;
  if (/^\s*import\s/m.test(source)) {
    throw new UnsupportedModuleError("This file imports other modules. Pasted code must be self-contained; to test a file with imports, use a Git repository.");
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
