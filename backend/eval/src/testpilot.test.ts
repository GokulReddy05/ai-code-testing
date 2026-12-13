import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RoundRun, TestSession } from "@testingtool/engine";
import { Generator, type LlmClient, type LlmReply, type LlmRequest } from "@testingtool/generator";
import { afterEach, describe, expect, it } from "vitest";
import { functionsOf, markdownSnippets, runTestPilot, testpilotPrompt } from "./index.ts";

const SOURCE = `/**
 * Add two numbers.
 * @param {number} a first
 */
function add(a, b) {
  return a + b;
}
/** Halve a number. */
function half(x) {
  return x / 2;
}
module.exports = { add, half };
`;

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), "tt-tp-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("TestPilot prompts (paper §2)", () => {
  const project = tempDir();
  writeFileSync(path.join(project, "README.md"), "# math\n\n```js\nconst m = require('math');\nm.add(1, 2); // 3\n```\n\n```js\nm.other();\n```\n");
  mkdirSync(path.join(project, "node_modules", "x"), { recursive: true });
  writeFileSync(path.join(project, "node_modules", "x", "README.md"), "```js\nadd()\n```\n"); // never mined
  const fns = functionsOf("math.js", SOURCE, markdownSnippets(project));

  it("mines fenced snippets that mention the function, outside node_modules", () => {
    expect(markdownSnippets(project)).toHaveLength(2);
    expect(fns.find((f) => f.name === "add")!.snippets).toEqual(["const m = require('math');\nm.add(1, 2); // 3"]);
    expect(fns.find((f) => f.name === "half")!.snippets).toEqual([]);
  });

  it("orders metadata as in the paper: snippets, doc comment, body, signature; then the open test", () => {
    const p = testpilotPrompt(fns[0]!, ["snippets", "doc", "body"], { targetFile: "math.js", project: { name: "math", tools: [] } });
    const at = (s: string) => p.indexOf(s);
    expect(at("// usage #1")).toBeGreaterThan(at("let pkg = require('math');"));
    expect(at("// /**")).toBeGreaterThan(at("// usage #1"));
    expect(at("// function add(a, b) {")).toBeGreaterThan(at("// /**"));
    expect(at("// math.js: add(")).toBeGreaterThan(at("// function add(a, b) {"));
    expect(p.trimEnd().endsWith("it('test add', async function() {")).toBe(true);
    // The base prompt has the signature only.
    const base = testpilotPrompt(fns[0]!, [], { targetFile: "math.js" });
    expect(base).not.toContain("usage #1");
    expect(base).not.toContain("return a + b");
  });

  it("RetryWithError shows the failing test and its error, then asks for the fixed test", () => {
    const p = testpilotPrompt(fns[0]!, [], { targetFile: "math.js" }, { test: "assert.strictEqual(mod.add(1, 2), 4);", error: "3 !== 4" });
    expect(p).toContain("// the test above fails with the following error:");
    expect(p).toContain("3 !== 4");
    expect(p.trimEnd().endsWith("// fixed test:\n  it('test add', async function() {")).toBe(true);
  });
});

/** Fake Gemini: the first answer for `add` is wrong (expects 4); its retry is right. `half` is right first time. */
class FakeGemini implements LlmClient {
  readonly inputs: string[] = [];
  async complete(req: LlmRequest): Promise<LlmReply> {
    this.inputs.push(req.input);
    const n = this.inputs.length;
    let body: string;
    if (req.input.includes("fails with the following error")) body = "assert.strictEqual(mod.add(1, 2), 3); // fixed";
    else if (req.input.includes("it('test add'")) body = `assert.strictEqual(mod.add(1, 2), 4); // try ${n}`;
    else body = "assert.strictEqual(mod.half(4), 2);"; // the same test every time: deduplicated
    return { text: JSON.stringify({ body }), inputTokens: 10, outputTokens: 5 };
  }
}

/** Fake sandbox: a test fails if its body asserts that add(1, 2) is 4. */
class FakeSession implements TestSession {
  readonly files: string[] = [];
  async prepare() {}
  async dispose() {}
  async run(file: { path: string; content: string }): Promise<RoundRun> {
    this.files.push(file.content);
    const blocks = file.content.split(/\n {2}it\(/).slice(1);
    return {
      reportFound: true,
      cases: blocks.map((b) => {
        const title = JSON.parse(/^("[^"]*")/.exec(b)![1]!) as string;
        const fails = b.includes("mod.add(1, 2), 4)");
        return { fullTitle: title, title, outcome: fails ? "failed" : "passed", durationMs: 1, ...(fails ? { message: "3 !== 4" } : {}) };
      }),
      coverage: { line: 100, branch: 100 },
      lineStatus: null,
      stderrTail: "",
    };
  }
}

describe("TestPilot algorithm (paper Algorithm 2, with a request budget)", () => {
  it("keeps passing tests only, retries each failing test once, deduplicates, and respects the budget", async () => {
    const client = new FakeGemini();
    const session = new FakeSession();
    const generator = new Generator({ client, model: "fake", cacheDir: tempDir() });
    const run = await runTestPilot({ generator, session, targetFile: "math.js", source: SOURCE, projectDir: tempDir(), maxRequests: 9 });

    expect(run.requests).toBeLessThanOrEqual(9);
    // Initial budget: floor(9 * 2/3) = 6 prompts; `half` repeats the same test, so it is kept once.
    expect(run.tests.filter((t) => t.fn === "half")).toHaveLength(1);
    const adds = run.tests.filter((t) => t.fn === "add");
    expect(adds.every((t) => t.outcome === "failed")).toBe(true);
    // One retry per failing test while the budget lasts; identical retries are run only once.
    expect(adds.filter((t) => t.retry).map((t) => t.retry!.outcome)).toEqual(["passed"]);
    expect(client.inputs.filter((i) => i.includes("fails with the following error"))).toHaveLength(run.requests - 6);
    // The final suite: half's test and add's fixed retry. Never a failing test.
    expect(session.files.at(-1)).toContain("mod.half(4), 2");
    expect(session.files.at(-1)).toContain("mod.add(1, 2), 3");
    expect(session.files.at(-1)).not.toContain("mod.add(1, 2), 4)");
  });
});
