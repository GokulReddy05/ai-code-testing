/**
 * The rule that stops a repair from hiding a bug: a repair may correct what a test EXPECTS, never
 * what it TESTS. No AI: the test is parsed (not run) and the values it passes to the code are listed.
 *
 *   assert.throws(() => mod.applyDiscount(100, -1), RangeError)
 *     inputs: applyDiscount argument 1 = 100, applyDiscount argument 2 = -1
 *
 * Expected values are not inputs: every assert argument but the checked one, supertest's .expect(…),
 * and calls that only inspect a result (text.includes("x")). Adding inputs (more setup) is allowed.
 */
import ts from "typescript-api";

/** Calls that look at a result instead of feeding the code under test. */
const INSPECTS_RESULT = new Set(["includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "test", "substring", "substr", "slice", "charAt", "split", "replace", "trim", "join", "toString", "toFixed", "hasOwnProperty", "require"]);

/** Every literal value the test passes to a call, as "name argument N = value". */
export function testInputs(body: string): Set<string> {
  const file = ts.createSourceFile("t.js", `(async function () {\n${body}\n})`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const inputs = new Set<string>();

  // var pct = -1; f(100, pct) passes -1 as well.
  const variables = new Map<string, ts.Expression>();
  const collect = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !variables.has(n.name.text)) variables.set(n.name.text, n.initializer);
    ts.forEachChild(n, collect);
  };
  collect(file);

  /** The literals inside one argument. Calls inside it are left to `visit`. */
  const values = (n: ts.Node, label: string, seen: ReadonlySet<string>): void => {
    const literal = literalText(n);
    if (literal !== null) {
      inputs.add(`${label} = ${literal}`);
    } else if (ts.isIdentifier(n)) {
      const init = variables.get(n.text);
      if (init && !seen.has(n.text)) values(init, label, new Set([...seen, n.text]));
    } else if (ts.isPropertyAssignment(n)) {
      values(n.initializer, `${label}.${n.name.getText(file).replace(/^['"]|['"]$/g, "")}`, seen);
    } else if (!ts.isFunctionLike(n) && !ts.isCallExpression(n) && !ts.isNewExpression(n) && !ts.isPropertyAccessExpression(n)) {
      ts.forEachChild(n, (c) => values(c, label, seen));
    }
  };

  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const args = [...(n.arguments ?? [])];
      const name = calleeName(n.expression);
      if (isAssert(n.expression)) {
        // assert.equal(actual, expected): only the checked value can hold inputs. Some tests write it the other way round.
        const checked = args[0] && literalText(args[0]) !== null ? args[1] : args[0];
        if (checked) visit(checked);
        return;
      }
      visit(n.expression);
      if (name === "expect" && ts.isPropertyAccessExpression(n.expression)) return;
      if (!INSPECTS_RESULT.has(name)) args.forEach((a, i) => values(a, `${name} argument ${i + 1}`, new Set()));
      args.forEach(visit);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return inputs;
}

/** The inputs of `before` that `after` no longer uses. Empty = the repair kept what the test tests. */
export function lostInputs(before: string, after: string): string[] {
  const kept = testInputs(after);
  return [...testInputs(before)].filter((i) => !kept.has(i));
}

/** A literal in one spelling ('a' and "a" are the same value), or null when the node is not a literal. */
function literalText(n: ts.Node): string | null {
  if (ts.isStringLiteralLike(n)) return JSON.stringify(n.text);
  if (ts.isNumericLiteral(n) || ts.isBigIntLiteral(n) || ts.isRegularExpressionLiteral(n)) return n.text;
  if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand)) return `${ts.tokenToString(n.operator)}${n.operand.text}`;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return "true";
  if (n.kind === ts.SyntaxKind.FalseKeyword) return "false";
  if (n.kind === ts.SyntaxKind.NullKeyword) return "null";
  if (ts.isIdentifier(n) && ["undefined", "NaN", "Infinity"].includes(n.text)) return n.text;
  if (ts.isArrayLiteralExpression(n) && n.elements.length === 0) return "[]";
  if (ts.isObjectLiteralExpression(n) && n.properties.length === 0) return "{}";
  return null;
}

function calleeName(e: ts.Expression): string {
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return ts.isIdentifier(e) ? e.text : "call";
}

/** assert(…), assert.equal(…), assert.strict.equal(…) */
function isAssert(e: ts.Expression): boolean {
  while (ts.isPropertyAccessExpression(e)) e = e.expression;
  return ts.isIdentifier(e) && e.text === "assert";
}
