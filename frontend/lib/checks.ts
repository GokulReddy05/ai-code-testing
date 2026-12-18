/**
 * What a test checks, read from its code, so the results page can show "input → expected result"
 * without the user opening the code (docs/UI-DESIGN.md 3e). It understands the styles the AI
 * writes: node `assert.*`, Jest-style `expect(x).toBe(y)`, and supertest `request(app).get(..).expect(..)`.
 * Anything else is simply not shown; the code is still one click away.
 */
export interface Check {
  /** What the code was given, e.g. `format(1024, { unit: 'KB' })` or `GET /users`. */
  input: string;
  /** What the test expects back, e.g. `'1KB'`, `null`, `throws RangeError`, `200`. */
  expected: string;
}

/** The arguments of the call whose "(" is at `open`, split at top-level commas, and the index after ")". */
function callArgs(code: string, open: number): { args: string[]; end: number } | null {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = open + 1;
  for (let i = open; i < code.length; i++) {
    const c = code[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) {
        const last = code.slice(start, i).trim();
        if (last || args.length) args.push(last);
        return { args, end: i + 1 };
      }
    } else if (c === "," && depth === 1) {
      args.push(code.slice(start, i).trim());
      start = i + 1;
    }
  }
  return null;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** `() => x`, `function () { return x; }` or `() => { x; }` → `x`. */
function body(fn: string): string {
  const arrow = /^(?:async\s*)?\([^)]*\)\s*=>\s*([\s\S]*)$/.exec(fn) ?? /^(?:async\s*)?function\s*\w*\s*\([^)]*\)\s*([\s\S]*)$/.exec(fn);
  let b = arrow ? arrow[1]!.trim() : fn;
  if (b.startsWith("{") && b.endsWith("}")) b = b.slice(1, -1).trim();
  return b.replace(/^return\s+/, "").replace(/;\s*$/, "");
}

/** `RangeError`, `/negative/`, `{ message: 'x' }` → a short "throws …". */
function throwsText(arg: string | undefined): string {
  return arg ? `throws ${squash(arg)}` : "throws an error";
}

export function checksIn(code: string | undefined, target?: string): Check[] {
  if (!code) return [];
  // Inline simple variables: `var result = mod(1024); assert.strictEqual(result, '1KB')`.
  const vars = new Map<string, string>();
  // Only a call's result: `let called = false` is a flag the test changes later, not the input.
  for (const m of code.matchAll(/\b(?:var|let|const)\s+(\w+)\s*=\s*([^;\n]+);/g)) if (/\w\s*\(/.test(m[2]!)) vars.set(m[1]!, m[2]!.trim());
  const show = (expr: string) => {
    let s = squash(vars.get(expr.trim()) ?? expr);
    s = s.replace(/^await\s+/, "");
    // The module under test is imported as `mod`; show the function's own name.
    s = s.replace(/\bmod\.(\w+)/g, "$1");
    if (target) s = s.replace(/\bmod\(/g, `${target}(`);
    return s;
  };

  const out: Check[] = [];
  const add = (input: string, expected: string) => {
    if (input && expected && out.length < 6) out.push({ input: show(input), expected: squash(expected) });
  };

  // node:assert
  for (const m of code.matchAll(/\bassert(?:\.(\w+))?\s*\(/g)) {
    const call = callArgs(code, m.index! + m[0].length - 1);
    if (!call) continue;
    const [a, b] = call.args;
    const kind = m[1] ?? "ok";
    if (/^(strictEqual|equal|deepStrictEqual|deepEqual)$/.test(kind)) add(a!, b ?? "");
    else if (/^(notStrictEqual|notEqual|notDeepStrictEqual)$/.test(kind)) add(a!, `not ${b}`);
    else if (kind === "ok") add(a!, "true");
    else if (kind === "throws" || kind === "rejects") add(body(a ?? ""), throwsText(b));
    else if (kind === "doesNotThrow") add(body(a ?? ""), "does not throw");
  }

  // expect(x).toBe(y) and friends (Jest, Vitest)
  for (const m of code.matchAll(/(?<![.\w])expect\s*\(/g)) {
    const subject = callArgs(code, m.index! + m[0].length - 1);
    if (!subject) continue;
    const rest = /^\s*\.(not\.)?(\w+)\s*\(/.exec(code.slice(subject.end));
    if (!rest) continue;
    const matcher = callArgs(code, subject.end + rest[0].length - 1);
    const want = matcher?.args[0] ?? "";
    const not = rest[1] ? "not " : "";
    const a = subject.args[0] ?? "";
    if (/^(toThrow|toThrowError)$/.test(rest[2]!)) add(body(a), rest[1] ? "does not throw" : throwsText(want || undefined));
    else if (/^(toBeNull)$/.test(rest[2]!)) add(a, `${not}null`);
    else if (/^(toBeUndefined)$/.test(rest[2]!)) add(a, `${not}undefined`);
    else if (/^(toBeTruthy)$/.test(rest[2]!)) add(a, `${not}truthy`);
    else if (/^(toBeFalsy)$/.test(rest[2]!)) add(a, `${not}falsy`);
    else if (/^(toBe|toEqual|toStrictEqual)$/.test(rest[2]!)) add(a, `${not}${want}`);
    else if (want) add(a, `${not}${rest[2]!.replace(/^to/, "").replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).trim()} ${want}`);
  }

  // supertest: request(app).get('/x').send(..).expect(200)
  for (const m of code.matchAll(/\.(get|post|put|patch|delete|del|head|options)\s*\(\s*(['"`])([^'"`]*)\2/g)) {
    const method = m[1] === "del" ? "DELETE" : m[1]!.toUpperCase();
    const after = code.slice(m.index! + m[0].length);
    const until = after.search(/\brequest\s*\(|\bit\s*\(/);
    const chain = until >= 0 ? after.slice(0, until) : after;
    const expects: string[] = [];
    for (const e of chain.matchAll(/\.expect\s*\(/g)) {
      const c = callArgs(chain, e.index! + e[0].length - 1);
      const first = c?.args[0];
      if (first && !/^(?:function|\(|async)/.test(first)) expects.push(c!.args.join(" "));
    }
    if (expects.length) add(`${method} ${m[3]}`, expects.map(squash).join(", "));
  }
  return out;
}
