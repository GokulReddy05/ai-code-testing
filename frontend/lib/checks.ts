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
  /**
   * equal: the output must equal `expected`, so a pass proves the output was exactly that.
   * throws: the code must throw. other: a weaker check ("not X", "truthy", an HTTP header).
   */
  kind: "equal" | "throws" | "other";
  /**
   * When the check looks at a variable or field rather than a call's result (`code`, `nextCalled`,
   * `req.user.id`): its name. `input` is then the call the test made to the code, and `setup` the
   * plain values it passed, e.g. `req = { headers: {} }`.
   */
  subject?: string;
  setup?: string[];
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

  // The call the test makes to the code under test, and the plain values it passes in.
  const objects = new Map<string, string>();
  for (const m of code.matchAll(/\b(?:var|let|const)\s+(\w+)\s*=\s*(\{[^;\n]*\}|\[[^;\n]*\]|'[^']*'|"[^"]*"|-?\d[\d.]*)\s*;/g)) {
    if (!/=>|function/.test(m[2]!)) objects.set(m[1]!, squash(m[2]!));
  }
  const callAt = /\bmod(?:\.\w+)?\s*\(/.exec(code);
  const callArgsFound = callAt ? callArgs(code, callAt.index + callAt[0].length - 1) : null;
  const call = callAt && callArgsFound ? `${callAt[0].replace(/\s*\($/, "")}(${callArgsFound.args.join(", ")})` : null;
  const setup = callArgsFound ? callArgsFound.args.filter((a) => objects.has(a)).map((a) => `${a} = ${objects.get(a)}`) : [];

  // `const res = await request(app).get('/users/1')`: a check on `res.body` is about that request.
  const responses = new Map<string, { input: string; setup: string[] }>();
  for (const m of code.matchAll(/\b(?:var|let|const)\s+(\w+)\s*=\s*await\s+request\s*\(\s*\w+\s*\)\s*\.(get|post|put|patch|delete|del|head|options)\s*\(\s*(['"`])([^'"`]*)\3/g)) {
    responses.set(m[1]!, { input: requestText(m[2]!, m[4]!), setup: sentBody(code.slice(m.index! + m[0].length)) });
  }

  const found: Array<Check & { at: number }> = [];
  let at = 0; // where the check stands in the code, so checks are listed in the order they run
  const out = { push: (c: Check) => found.push({ ...c, at }) };
  const add = (input: string, expected: string, kind: Check["kind"] = "other") => {
    if (!input || !expected) return;
    const shown = show(input);
    const response = [...responses].find(([name]) => new RegExp(`\\b${name}\\.`).test(shown))?.[1];
    if (response) {
      out.push({ input: response.input, subject: shown, expected: squash(expected), kind, ...(response.setup.length ? { setup: response.setup } : {}) });
      return;
    }
    // A variable or field (no call in it), and the test does call the code: show that call as the input.
    if (call && !/\(/.test(shown)) out.push({ input: show(call), subject: shown, expected: squash(expected), kind, ...(setup.length ? { setup } : {}) });
    else out.push({ input: shown, expected: squash(expected), kind });
  };

  // node:assert
  for (const m of code.matchAll(/\bassert(?:\.(\w+))?\s*\(/g)) {
    at = m.index!;
    const call = callArgs(code, m.index! + m[0].length - 1);
    if (!call) continue;
    const [a, b] = call.args;
    const kind = m[1] ?? "ok";
    if (/^(strictEqual|equal|deepStrictEqual|deepEqual)$/.test(kind)) add(a!, b ?? "", "equal");
    else if (/^(notStrictEqual|notEqual|notDeepStrictEqual)$/.test(kind)) add(a!, `not ${b}`);
    else if (kind === "ok") add(a!, "true");
    else if (kind === "throws" || kind === "rejects") add(body(a ?? ""), throwsText(b), "throws");
    else if (kind === "doesNotThrow") add(body(a ?? ""), "does not throw");
  }

  // expect(x).toBe(y) and friends (Jest, Vitest)
  for (const m of code.matchAll(/(?<![.\w])expect\s*\(/g)) {
    at = m.index!;
    const subject = callArgs(code, m.index! + m[0].length - 1);
    if (!subject) continue;
    const rest = /^\s*\.(not\.)?(\w+)\s*\(/.exec(code.slice(subject.end));
    if (!rest) continue;
    const matcher = callArgs(code, subject.end + rest[0].length - 1);
    const want = matcher?.args[0] ?? "";
    const not = rest[1] ? "not " : "";
    const a = subject.args[0] ?? "";
    if (/^(toThrow|toThrowError)$/.test(rest[2]!)) add(body(a), rest[1] ? "does not throw" : throwsText(want || undefined), rest[1] ? "other" : "throws");
    else if (/^(toBeNull)$/.test(rest[2]!)) add(a, `${not}null`, not ? "other" : "equal");
    else if (/^(toBeNaN)$/.test(rest[2]!)) add(a, `${not}NaN`, not ? "other" : "equal");
    else if (/^(toBeUndefined)$/.test(rest[2]!)) add(a, `${not}undefined`);
    else if (/^(toBeTruthy)$/.test(rest[2]!)) add(a, `${not}truthy`);
    else if (/^(toBeFalsy)$/.test(rest[2]!)) add(a, `${not}falsy`);
    else if (/^(toBe|toEqual|toStrictEqual)$/.test(rest[2]!)) add(a, `${not}${want}`, not ? "other" : "equal");
    else if (want) add(a, `${not}${rest[2]!.replace(/^to/, "").replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).trim()} ${want}`);
  }

  // supertest: request(app).get('/x').send(..).expect(200)
  for (const m of code.matchAll(/\.(get|post|put|patch|delete|del|head|options)\s*\(\s*(['"`])([^'"`]*)\2/g)) {
    at = m.index!;
    const after = code.slice(m.index! + m[0].length);
    const until = after.search(/\brequest\s*\(|\bit\s*\(/);
    const chain = until >= 0 ? after.slice(0, until) : after;
    const expects: string[] = [];
    for (const e of chain.matchAll(/\.expect\s*\(/g)) {
      const c = callArgs(chain, e.index! + e[0].length - 1);
      const first = c?.args[0];
      if (first && !/^(?:function|\(|async)/.test(first)) expects.push(c!.args.join(" "));
    }
    // A single status code is an exact check: the response had that status.
    const setup = sentBody(chain);
    if (expects.length) {
      out.push({
        input: requestText(m[1]!, m[3]!),
        expected: expects.map(squash).join(", "),
        kind: expects.length === 1 && /^\d{3}$/.test(expects[0]!.trim()) ? "equal" : "other",
        ...(setup.length ? { setup } : {}),
      });
    }
  }
  return found
    .sort((a, b) => a.at - b.at)
    .slice(0, 6)
    .map(({ at: _at, ...c }) => c);
}

const requestText = (method: string, url: string) => `${method === "del" ? "DELETE" : method.toUpperCase()} ${url}`;

/** The JSON a request sends, from its own `.send({...})`, e.g. ["body = { name: 'a' }"]. */
function sentBody(chain: string): string[] {
  const end = chain.search(/;|\brequest\s*\(/);
  const own = end >= 0 ? chain.slice(0, end) : chain;
  const m = /\.send\s*\(/.exec(own);
  const sent = m ? callArgs(own, m.index + m[0].length - 1)?.args[0] : undefined;
  return sent ? [`body = ${squash(sent)}`] : [];
}

/** What the code actually gave for one check, as far as the run tells us. */
export interface Actual {
  text: string;
  /** "pass": proven by a passing check; "fail": the runner's actual value; "unknown": not shown by the run. */
  state: "pass" | "fail" | "unknown";
}

type Failure = { assertion?: { expected: string; actual: string }; message?: string };

/** What the code gave, or null when the failure records no value. An HTTP check (supertest) has the real answer only in its message. */
export function gotText(f: Failure): string | null {
  const http = /^expected [\s\S]*?, got ("[\s\S]*"|'[\s\S]*')$/i.exec((f.message ?? "").trim()) ?? /^expected [\s\S]*?, got (?:[a-z-]+ )?([\s\S]+)$/i.exec((f.message ?? "").trim());
  if (http) return http[1]!.replace(/<br>[\s\S]*$/, "…'");
  return f.assertion?.actual ?? null;
}

/** The check sends an HTTP request, e.g. `GET /users`. */
export const isRequest = (c: Pick<Check, "input">) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) /.test(c.input);

/** Which check failed: the one whose expected value is the runner's, else the first. */
export function failingCheck(checks: readonly Check[], f: Failure): number {
  // supertest: `expected 404 "Not Found", got 200 "OK"` is about a request, not about an assert on its body.
  const status = /^expected (\d{3}) "/.exec((f.message ?? "").trim())?.[1];
  if (status) return Math.max(0, checks.findIndex((c) => !c.subject && isRequest(c) && new RegExp(`\\b${status}\\b`).test(c.expected)));
  if (!f.assertion) return 0;
  const want = bare(f.assertion.expected);
  return Math.max(0, checks.findIndex((c) => bare(c.expected) === want || (c.kind === "other" && bare(c.expected).endsWith(want))));
}

const bare = (s: string) => s.replace(/^['"`]|['"`]$/g, "").replace(/\s+/g, "");

/**
 * The Actual-output column. A passing equality check proves the output equalled the expected value.
 * A failing test reports one actual value (the first failed assertion): it goes on the check whose
 * expected value matches the runner's, else the first one; later checks never ran.
 */
export function actualsFor(
  checks: readonly Check[],
  result: { status: "passed" | "failed" | "not-run" | "waiting"; assertion?: { expected: string; actual: string }; message?: string },
): Actual[] {
  if (result.status === "waiting") return checks.map(() => ({ text: "–", state: "unknown" }));
  if (result.status === "passed") {
    return checks.map((c) =>
      c.kind === "equal" ? { text: c.expected, state: "pass" } : c.kind === "throws" ? { text: c.expected.replace(/^throws/, "threw"), state: "pass" } : { text: "as expected", state: "pass" },
    );
  }
  const missing = /^Missing expected (exception|rejection)/.test(result.message ?? "") ? "no error" : null;
  const reason = missing ?? gotText(result) ?? (result.message ?? "").split("\n").find((l) => l.trim())?.trim() ?? "failed";
  if (result.status === "not-run") return checks.map((_, i) => (i === 0 ? { text: "did not run", state: "unknown" } : { text: "–", state: "unknown" }));
  const at = failingCheck(checks, result);
  return checks.map((_, i) => (i === at ? { text: reason, state: "fail" } : i < at ? { text: "as expected", state: "pass" } : { text: "not reached", state: "unknown" }));
}
