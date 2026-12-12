/**
 * Reads one JS/TS file as a syntax tree and returns its testable units:
 * functions, class methods, `obj.name = function` assignments (common in older
 * CommonJS code such as Express), and HTTP routes like `app.get("/users/:id", …)`.
 *
 * It never runs the code. For each unit it builds an IntentSpec from everything
 * EXCEPT the body: name, signature, JSDoc, leading comments, README, route path.
 */
import type { IntentSource, IntentSpec, ParamIntent, Unit, UnitKind } from "@testingtool/core";
import ts from "typescript-api";

export interface AnalyzeOptions {
  /** The project README, searched for a section that mentions each unit. */
  readme?: string;
}

type FunctionLike = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all"]);

export function analyzeFile(file: string, text: string, opts: AnalyzeOptions = {}): Unit[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindFor(file));
  const readme = opts.readme ? splitReadme(opts.readme) : [];
  const exportedNames = collectCommonJsExports(sf);
  const units: Unit[] = [];
  const usedIds = new Set<string>();

  function add(name: string, kind: UnitKind, exported: boolean, host: ts.Node, fn: FunctionLike | undefined, route?: { method: string; path: string }) {
    const startPos = host.getStart(sf, true); // include the JSDoc above it
    let id = `${file}#${name}`;
    const startLine = sf.getLineAndCharacterOfPosition(host.getStart(sf)).line + 1;
    if (usedIds.has(id)) id = `${id}@${startLine}`;
    usedIds.add(id);
    units.push({
      id,
      file,
      name,
      kind,
      exported,
      startLine,
      endLine: sf.getLineAndCharacterOfPosition(host.getEnd()).line + 1,
      source: text.slice(startPos, host.getEnd()),
      intent: buildIntent(sf, text, name, host, fn, readme, route),
    });
  }

  for (const stmt of sf.statements) {
    // function applyDiscount(...) {}  /  export function …  /  export default function …
    if (ts.isFunctionDeclaration(stmt) && stmt.body) {
      const name = stmt.name?.text ?? "default";
      add(name, "function", hasExportModifier(stmt) || exportedNames.has(name), stmt, stmt);
      continue;
    }

    // const f = () => {}  /  var proto = module.exports = function (options) {}
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const { fn, viaModuleExports } = unwrapAssignedFunction(decl.initializer);
        if (!fn) continue;
        const name = decl.name.text;
        add(name, "function", hasExportModifier(stmt) || viaModuleExports || exportedNames.has(name), stmt, fn);
      }
      continue;
    }

    // exports.x = function () {}  /  proto.handle = function handle() {}  /  module.exports = function () {}
    if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression) && stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const { left, right } = stmt.expression;
      const { fn } = unwrapAssignedFunction(right);
      if (!fn) continue;
      const target = left.getText(sf);
      if (target === "module.exports") {
        add(fn.name && ts.isIdentifier(fn.name) ? fn.name.text : "default", "function", true, stmt, fn);
      } else if (ts.isPropertyAccessExpression(left)) {
        const name = target.replace(/^module\.exports\./, "").replace(/^exports\./, "");
        const base = rootIdentifier(left);
        const exported = name !== target || (base !== undefined && exportedNames.has(base));
        add(name, name.includes(".") ? "method" : "function", exported, stmt, fn);
      }
      continue;
    }

    // class Cart { total() {} }
    if (ts.isClassDeclaration(stmt) && stmt.name) {
      const cls = stmt.name.text;
      const exported = hasExportModifier(stmt) || exportedNames.has(cls);
      for (const member of stmt.members) {
        if (ts.isMethodDeclaration(member) && member.body && member.name && !isPrivate(member)) {
          add(`${cls}.${member.name.getText(sf)}`, "method", exported, member, member);
        }
      }
    }
  }

  // HTTP routes anywhere in the file: app.get("/path", handler), router.post("/x", …)
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text.toLowerCase();
      const first = node.arguments[0];
      if (HTTP_METHODS.has(method) && first && ts.isStringLiteralLike(first) && first.text.startsWith("/") && node.arguments.length >= 2) {
        const host = ts.isExpressionStatement(node.parent) ? node.parent : node;
        const route = { method: method.toUpperCase(), path: first.text };
        add(`${route.method} ${route.path}`, "route", true, host, undefined, route);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  return units;
}

// ── intent ──────────────────────────────────────────────────────────

function buildIntent(
  sf: ts.SourceFile,
  text: string,
  name: string,
  host: ts.Node,
  fn: FunctionLike | undefined,
  readme: ReadmeSection[],
  route: { method: string; path: string } | undefined,
): IntentSpec {
  const doc = readJsDoc(host);
  const params: ParamIntent[] = (fn?.parameters ?? []).map((p) => {
    const pname = p.name.getText(sf);
    const fromDoc = doc.params.get(pname);
    const param: ParamIntent = { name: pname, optional: Boolean(p.questionToken || p.initializer || fromDoc?.optional) };
    const type = p.type?.getText(sf) ?? fromDoc?.type;
    if (type !== undefined) param.type = type;
    if (fromDoc?.doc) param.doc = fromDoc.doc;
    return param;
  });

  const returnType = fn?.type?.getText(sf) ?? doc.returns?.type;
  const shortName = name.split(".").pop() ?? name;
  const signature = route
    ? `${route.method} ${route.path}`
    : `${name}(${params.map((p) => `${p.name}${p.optional ? "?" : ""}${p.type ? `: ${p.type}` : ""}`).join(", ")})${returnType ? `: ${returnType}` : ""}`;

  const comments = leadingPlainComments(text, host);
  const readmeText = findReadmeSection(readme, route ? route.path : shortName);

  const sources: IntentSource[] = ["signature", "name"];
  if (doc.found) sources.push("jsdoc");
  if (comments.length > 0) sources.push(route ? "route-doc" : "comment");
  if (readmeText) sources.push("readme");

  const intent: IntentSpec = { signature, params, throws: doc.throws, otherTags: doc.other, comments, sources };
  if (doc.summary) intent.summary = doc.summary;
  if (doc.returns || returnType) {
    intent.returns = {};
    if (returnType) intent.returns.type = returnType;
    if (doc.returns?.doc) intent.returns.doc = doc.returns.doc;
  }
  if (readmeText) intent.readme = readmeText;
  if (route) intent.route = route;
  return intent;
}

interface DocInfo {
  found: boolean;
  summary?: string;
  params: Map<string, { type?: string; doc?: string; optional: boolean }>;
  returns?: { type?: string; doc?: string };
  throws: Array<{ type?: string; doc?: string }>;
  other: string[];
}

function commentText(c: string | ts.NodeArray<ts.JSDocComment> | undefined): string {
  return (ts.getTextOfJSDocComment(c) ?? "").replace(/^\s*-\s*/, "").trim();
}

function readJsDoc(host: ts.Node): DocInfo {
  const info: DocInfo = { found: false, params: new Map(), throws: [], other: [] };
  const docs = (host as { jsDoc?: ts.JSDoc[] }).jsDoc;
  const doc = docs?.at(-1); // the comment closest to the code
  if (!doc) return info;
  info.found = true;
  const summary = commentText(doc.comment);
  if (summary) info.summary = summary;
  for (const tag of doc.tags ?? []) {
    const body = commentText(tag.comment);
    if (ts.isJSDocParameterTag(tag)) {
      const type = tag.typeExpression?.type.getText();
      const entry: { type?: string; doc?: string; optional: boolean } = { optional: tag.isBracketed || (type?.endsWith("=") ?? false) };
      if (type !== undefined) entry.type = type.replace(/=$/, "");
      if (body) entry.doc = body;
      info.params.set(tag.name.getText(), entry);
    } else if (ts.isJSDocReturnTag(tag)) {
      info.returns = {};
      const type = tag.typeExpression?.type.getText();
      if (type !== undefined) info.returns.type = type;
      if (body) info.returns.doc = body;
    } else if (ts.isJSDocThrowsTag(tag)) {
      const t: { type?: string; doc?: string } = {};
      const type = tag.typeExpression?.type.getText();
      if (type !== undefined) t.type = type;
      if (body) t.doc = body;
      info.throws.push(t);
    } else {
      info.other.push(`@${tag.tagName.text}${body ? ` ${body}` : ""}`);
    }
  }
  return info;
}

/** Plain (non-JSDoc) comments directly above the unit. Comments inside the body are never read. */
function leadingPlainComments(text: string, host: ts.Node): string[] {
  const ranges = ts.getLeadingCommentRanges(text, host.getFullStart()) ?? [];
  return ranges
    .map((r) => text.slice(r.pos, r.end))
    .filter((c) => !c.startsWith("/**"))
    .map((c) =>
      c
        .replace(/^\/\/\s?/gm, "")
        .replace(/^\/\*+|\*+\/$/g, "")
        .replace(/^\s*\*\s?/gm, "")
        .trim(),
    )
    .filter((c) => c.length > 0);
}

// ── README ──────────────────────────────────────────────────────────

interface ReadmeSection {
  heading: string;
  body: string;
}

function splitReadme(md: string): ReadmeSection[] {
  const sections: ReadmeSection[] = [];
  let current: ReadmeSection = { heading: "", body: "" };
  for (const line of md.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) {
      if (current.heading || current.body.trim()) sections.push(current);
      current = { heading: line.replace(/^#+\s*/, ""), body: "" };
    } else {
      current.body += `${line}\n`;
    }
  }
  sections.push(current);
  return sections;
}

const README_LIMIT = 1200;

function findReadmeSection(sections: ReadmeSection[], needle: string): string | undefined {
  if (needle.length < 3) return undefined;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`(^|[^\\w$])${escaped}([^\\w$]|$)`);
  const hit = sections.find((s) => word.test(s.heading)) ?? sections.find((s) => word.test(s.body));
  if (!hit) return undefined;
  const textOut = `${hit.heading ? `${hit.heading}\n` : ""}${hit.body}`.trim();
  return textOut.length > README_LIMIT ? `${textOut.slice(0, README_LIMIT)}…` : textOut;
}

// ── helpers ─────────────────────────────────────────────────────────

function scriptKindFor(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (file.endsWith(".ts") || file.endsWith(".mts") || file.endsWith(".cts")) return ts.ScriptKind.TS;
  if (file.endsWith(".jsx")) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function hasExportModifier(node: ts.Node): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function isPrivate(m: ts.MethodDeclaration): boolean {
  return ts.isPrivateIdentifier(m.name) || (ts.getModifiers(m) ?? []).some((x) => x.kind === ts.SyntaxKind.PrivateKeyword);
}

/** `function () {}`, `() => {}`, or `module.exports = function () {}` on the right of `=`. */
function unwrapAssignedFunction(expr: ts.Expression): { fn?: ts.FunctionExpression | ts.ArrowFunction; viaModuleExports: boolean } {
  let e = expr;
  let viaModuleExports = false;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const leftText = e.left.getText();
    viaModuleExports = leftText === "module.exports" || leftText.startsWith("module.exports.") || leftText.startsWith("exports.");
    e = e.right;
  }
  if (ts.isFunctionExpression(e) || ts.isArrowFunction(e)) return { fn: e, viaModuleExports };
  return { viaModuleExports };
}

function rootIdentifier(e: ts.PropertyAccessExpression): string | undefined {
  let cur: ts.Expression = e;
  while (ts.isPropertyAccessExpression(cur)) cur = cur.expression;
  return ts.isIdentifier(cur) ? cur.text : undefined;
}

/** Names exported the CommonJS way: `module.exports = name`, `exports.x = name`, `var proto = module.exports = …`. */
function collectCommonJsExports(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left.getText(sf);
      if (left === "module.exports" || left.startsWith("module.exports.") || left.startsWith("exports.")) {
        if (ts.isIdentifier(node.right)) names.add(node.right.text);
        if (ts.isObjectLiteralExpression(node.right)) {
          for (const p of node.right.properties) {
            if (ts.isShorthandPropertyAssignment(p)) names.add(p.name.text);
            if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer)) names.add(p.initializer.text);
          }
        }
      }
      // var proto = module.exports = function () {}
      if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) && left === "module.exports") {
        names.add(node.parent.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}
