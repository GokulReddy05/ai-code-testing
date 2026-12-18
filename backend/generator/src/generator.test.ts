import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Script } from "node:vm";
import { analyzeFile } from "@testingtool/analyzer";
import { afterEach, describe, expect, it } from "vitest";
import {
  assembleTestFile,
  BudgetError,
  classifyRateLimit,
  Generator,
  InvalidResponseError,
  parseRepairTest,
  parseWriteTests,
  pickFlashLite,
  QuotaError,
  RateLimitError,
  writeTestsPrompt,
  type LlmClient,
  type LlmReply,
  type LlmRequest,
} from "./index.ts";

const PRICING = `/**
 * Apply a percentage discount to a price.
 * @param {number} price  Price in rupees, must be 0 or more.
 * @param {number} pct    Discount percent, from 0 to 100.
 * @returns {number} The discounted price, rounded to 2 decimals.
 * @throws {RangeError} If pct is outside 0–100.
 */
export function applyDiscount(price, pct) {
  if (pct > 100) throw new RangeError("pct must be 0–100");
  return Math.round(price * (1 - pct / 100) * 100) / 100;
}
`;

/** A fake Gemini: returns scripted replies (or throws scripted errors) and records every request. */
class FakeClient implements LlmClient {
  readonly requests: LlmRequest[] = [];
  constructor(private readonly script: Array<LlmReply | Error | ((req: LlmRequest) => LlmReply)>) {}
  async complete(req: LlmRequest): Promise<LlmReply> {
    this.requests.push(req);
    const next = this.script.length > 1 ? this.script.shift()! : this.script[0]!;
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(req) : next;
  }
}

const reply = (tests: Array<{ name: string; body: string }>, inputTokens = 100, outputTokens = 50): LlmReply => ({
  text: JSON.stringify({ tests }),
  inputTokens,
  outputTokens,
});

const dirs: string[] = [];
function cacheDir() {
  const d = mkdtempSync(path.join(tmpdir(), "tt-llm-"));
  dirs.push(d);
  return d;
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const units = analyzeFile("pricing.js", PRICING);
const writeInput = { fileName: "pricing.js", source: PRICING, units, uncoveredLines: [], existingTestNames: [], maxTests: 5 };
const okTests = [{ name: "applies a 10% discount", body: "assert.strictEqual(mod.applyDiscount(200, 10), 180);" }];

describe("Generator: cache, budget and quota", () => {
  it("serves the same question from the cache the second time, at no cost", async () => {
    const client = new FakeClient([reply(okTests)]);
    const dir = cacheDir();
    const g1 = new Generator({ client, model: "m", cacheDir: dir });
    expect(await g1.writeTests(writeInput)).toEqual([{ ...okTests[0], targets: [], checks: [] }]);
    const g2 = new Generator({ client, model: "m", cacheDir: dir }); // a later run, same cache folder
    await g2.writeTests(writeInput);
    expect(client.requests).toHaveLength(1);
    expect(g1.usage).toEqual({ calls: 1, cachedCalls: 0, inputTokens: 100, outputTokens: 50 });
    expect(g2.usage).toEqual({ calls: 0, cachedCalls: 1, inputTokens: 0, outputTokens: 0 });
  });

  it("a different model or a different sample is a different question", async () => {
    const client = new FakeClient([reply(okTests)]);
    const dir = cacheDir();
    await new Generator({ client, model: "m1", cacheDir: dir }).writeTests(writeInput);
    await new Generator({ client, model: "m2", cacheDir: dir }).writeTests(writeInput);
    const g = new Generator({ client, model: "m1", cacheDir: dir });
    await g.ask({ purpose: "write-tests", promptId: "write-tests", prompt: writeTestsPrompt(writeInput), schema: {}, parse: (x) => x, sample: 1 });
    expect(client.requests).toHaveLength(3);
  });

  it("sends the fixed settings: temperature 0, a seed, and the JSON schema", async () => {
    const client = new FakeClient([reply(okTests)]);
    await new Generator({ client, model: "m", cacheDir: cacheDir() }).writeTests(writeInput);
    expect(client.requests[0]).toMatchObject({ model: "m", temperature: 0, seed: 7, maxOutputTokens: 8192 });
    expect(client.requests[0]!.schema).toMatchObject({ required: ["tests"] });
  });

  it("stops at our daily cap, and the count survives across runs", async () => {
    const client = new FakeClient([reply(okTests)]);
    const dir = cacheDir();
    await new Generator({ client, model: "m", cacheDir: dir, dailyCallLimit: 1 }).writeTests(writeInput);
    const later = new Generator({ client, model: "m", cacheDir: dir, dailyCallLimit: 1 });
    expect(later.dailyCallsRemaining()).toBe(0);
    await expect(later.writeTests({ ...writeInput, maxTests: 3 })).rejects.toBeInstanceOf(QuotaError);
    await expect(later.writeTests(writeInput)).resolves.toHaveLength(1); // cached answers stay free
  });

  it("stops at this run's call budget", async () => {
    const client = new FakeClient([reply(okTests)]);
    const g = new Generator({ client, model: "m", cacheDir: cacheDir(), maxCallsPerRun: 1 });
    await g.writeTests(writeInput);
    await expect(g.writeTests({ ...writeInput, maxTests: 2 })).rejects.toBeInstanceOf(BudgetError);
  });

  it("waits and retries on a per-minute rate limit", async () => {
    const waits: number[] = [];
    const client = new FakeClient([new RateLimitError("slow down", 1500), new RateLimitError("slow down", 2500), reply(okTests)]);
    const g = new Generator({ client, model: "m", cacheDir: cacheDir(), sleep: async (ms) => void waits.push(ms) });
    await expect(g.writeTests(writeInput)).resolves.toHaveLength(1);
    expect(waits).toEqual([1500, 2500]);
    expect(g.usage.calls).toBe(1);
  });

  it("passes Google's daily-quota error straight up (the run stops with 'quota')", async () => {
    const g = new Generator({ client: new FakeClient([new QuotaError("per day")]), model: "m", cacheDir: cacheDir() });
    await expect(g.writeTests(writeInput)).rejects.toBeInstanceOf(QuotaError);
  });
});

describe("Generator: replies in the wrong shape", () => {
  it("retries once with a note, and accepts a good second reply", async () => {
    const client = new FakeClient([{ text: "not json at all", inputTokens: 10, outputTokens: 5 }, reply(okTests)]);
    const g = new Generator({ client, model: "m", cacheDir: cacheDir() });
    await expect(g.writeTests(writeInput)).resolves.toHaveLength(1);
    expect(client.requests[1]!.input).toContain("could not be used");
    expect(g.usage.calls).toBe(2);
  });

  it("gives up after a second bad reply, keeping the raw text for debugging", async () => {
    const client = new FakeClient([{ text: '{"tests": []}', inputTokens: 1, outputTokens: 1 }]);
    const g = new Generator({ client, model: "m", cacheDir: cacheDir() });
    const err = await g.writeTests(writeInput).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidResponseError);
    expect((err as InvalidResponseError).raw).toBe('{"tests": []}');
  });

  it("never caches an unusable reply", async () => {
    const dir = cacheDir();
    const bad = new FakeClient([{ text: "{}", inputTokens: 1, outputTokens: 1 }]);
    await new Generator({ client: bad, model: "m", cacheDir: dir }).writeTests(writeInput).catch(() => {});
    const good = new FakeClient([reply(okTests)]);
    await new Generator({ client: good, model: "m", cacheDir: dir }).writeTests(writeInput);
    expect(good.requests).toHaveLength(1);
  });
});

describe("parsing and prompts", () => {
  it("drops empty, duplicate and already-existing tests, and respects the limit", () => {
    const parsed = parseWriteTests(
      {
        tests: [
          { name: "a", body: "assert.ok(1)" },
          { name: "A", body: "assert.ok(2)" },
          { name: "old", body: "assert.ok(3)" },
          { name: "", body: "x" },
          { name: "b", body: "  " },
          { name: "c", body: "assert.ok(4)", targets: ["f", 3], checks: ["f#behaviour", "f#behaviour", 1] },
          { name: "d", body: "assert.ok(5)" },
        ],
      },
      2,
      ["old"],
    );
    expect(parsed).toEqual([
      { name: "a", body: "assert.ok(1)", targets: [], checks: [] },
      { name: "c", body: "assert.ok(4)", targets: ["f"], checks: ["f#behaviour"] },
    ]);
  });

  it("refuses a 'repair' that no longer checks anything", () => {
    expect(() => parseRepairTest({ body: "assert.ok(true);", note: "" })).toThrow();
    expect(parseRepairTest({ body: "assert.strictEqual(mod.f(), 1);", note: "fixed" })).toEqual({ body: "assert.strictEqual(mod.f(), 1);", note: "fixed" });
  });

  it("the write-tests prompt carries the intent, numbered source, uncovered lines and the 'follow the docs' rule", () => {
    const p = writeTestsPrompt({ ...writeInput, uncoveredLines: [9], existingTestNames: ["applies a 10% discount"] });
    expect(p.system).toContain("follow the documentation");
    expect(p.input).toContain("throws {RangeError}: If pct is outside 0–100.");
    expect(p.input).toContain("   9 |   if (pct > 100)");
    expect(p.input).toContain("aim the new tests at them: 9");
    expect(p.input).toContain('"applies a 10% discount"');
    expect(p.input).toContain("Exported names: applyDiscount");
  });

  it("lists the open documented promises with their ids and asks for both sides of a range", () => {
    const p = writeTestsPrompt({ ...writeInput, openClauses: [{ id: "applyDiscount#throws-0", unit: "applyDiscount", kind: "throws", text: "applyDiscount throws RangeError: If pct is outside 0–100." }] });
    expect(p.input).toContain("- [applyDiscount#throws-0] applyDiscount throws RangeError: If pct is outside 0–100.");
    expect(p.system).toContain("test BOTH sides of it");
    expect(p.system).toContain('"checks"');
  });

  it("fake() and the file's own paths are added only when the file has imports to fake", () => {
    const tests = [{ name: "x", body: "assert.ok(mod);" }];
    const project = { name: "app", tools: [], fakes: [{ spec: "../config/db", kind: "cjs" as const }] };
    const f = assembleTestFile("src/controllers/admin.js", tests, project);
    expect(() => new Script(f.content)).not.toThrow();
    expect(f.content).toContain("function fake(spec, value)");
    expect(f.content).toContain("afterEach(function () { __ttFakes = {}; });");
    expect(writeTestsPrompt({ ...writeInput, project }).input).toContain("NO database, network");
    // The BugsJS evaluation passes no fakes: its test files and prompts must not change.
    const plain = { name: "express", tools: ["supertest"] };
    expect(assembleTestFile("lib/request.js", tests, plain).content).not.toMatch(/fake|require = /);
    expect(writeTestsPrompt({ ...writeInput, project: plain }).input).not.toMatch(/fake|besides the modules/);
  });

  it("tells the model how `mod` looks for an ES module, and only for one", () => {
    const esm = writeTestsPrompt({ ...writeInput, project: { name: "app", tools: [] }, source: "import { x } from './x.js';\nexport const registerUser = async (req, res) => {};" });
    expect(esm.input).toContain("`mod.default`");
    // A pasted file is converted to CommonJS before it runs: its prompt is unchanged.
    expect(writeTestsPrompt(writeInput).input).not.toContain("ES module");
  });

  it("assembles generated bodies into a valid CommonJS Mocha file", () => {
    const f = assembleTestFile("lib/pricing.js", [
      { name: 'quotes "inside"', body: "assert.strictEqual(mod.applyDiscount(1, 0), 1);\nawait Promise.resolve();" },
    ]);
    expect(f.path).toBe("tt-tests/generated.test.js");
    expect(f.content).toContain('require("../lib/pricing.js")');
    expect(() => new Script(f.content)).not.toThrow(); // it parses as JavaScript
  });

  it("project mode adds `pkg` and the allowed dev tools; a pasted file is unchanged", () => {
    const project = { name: "express", tools: ["supertest"] };
    const f = assembleTestFile("lib/request.js", [{ name: "x", body: "assert.ok(pkg);" }], project);
    expect(f.content).toContain('var pkg; try { pkg = require("../"); } catch (e) { pkg = undefined; } // the package "express"');
    // No test uses pkg: the package is not loaded (its "main" may be missing or start a server).
    expect(assembleTestFile("lib/request.js", [{ name: "x", body: "assert.ok(mod);" }], project).content).not.toContain("var pkg");
    expect(() => new Script(f.content)).not.toThrow();
    expect(assembleTestFile("lib/request.js", [{ name: "x", body: "assert.ok(1);" }]).content).not.toContain("pkg");
    expect(f.content).toContain("Test.prototype.then"); // old supertest gets a promise API
    expect(assembleTestFile("lib/x.js", [{ name: "x", body: "assert.ok(pkg);" }], { name: "lib", tools: [] }).content).not.toContain("supertest");

    const withProject = writeTestsPrompt({ ...writeInput, project });
    expect(withProject.input).toContain('`pkg`, the package itself (what users get from require("express"))');
    expect(withProject.input).toContain("require() these installed development tools, and nothing else: supertest");
    // Paste mode: the prompt text is exactly what it was, so earlier cached answers stay valid.
    expect(writeTestsPrompt(writeInput).input).not.toContain("pkg");
    expect(withProject.system).toBe(writeTestsPrompt(writeInput).system);
  });

  it("classifies Google's 429s into 'wait' or 'stop for today'", () => {
    expect(classifyRateLimit("Quota exceeded for metric generate_requests_per_day")).toBeInstanceOf(QuotaError);
    const wait = classifyRateLimit('Resource exhausted. "retryDelay": "17s"');
    expect(wait).toBeInstanceOf(RateLimitError);
    expect((wait as RateLimitError).retryAfterMs).toBe(17_500);
  });

  it("picks the newest Flash-Lite model and skips special-purpose ones", () => {
    expect(pickFlashLite(["gemini-2.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.1-flash-lite-preview-tts", "gemini-3.1-flash", "text-embedding-4"])).toBe(
      "gemini-3.1-flash-lite",
    );
    expect(pickFlashLite(["gemini-2.5-flash", "gemini-2.5-pro"])).toBe("gemini-2.5-flash");
  });

  it("the manifest records model, SDK, settings and prompt fingerprints", () => {
    const m = new Generator({ client: new FakeClient([reply(okTests)]), model: "m", cacheDir: cacheDir() }).manifest();
    expect(m.sdk).toBe("@google/genai@3.9.0");
    expect(m.settings["write-tests"].temperature).toBe(0);
    expect(m.prompts["write-tests"]).toMatch(/^[0-9a-f]{16}$/);
    expect(m.prompts["repair-test"]).toMatch(/^[0-9a-f]{16}$/);
  });
});
