/**
 * ONE real Gemini call, only with TT_LIVE=1 (costs about 1 call of quota; re-runs are free from the cache).
 * Proves: your key works, a Flash-Lite model is chosen, Gemini writes tests for a real file,
 * and those tests actually load and run in the Docker sandbox.
 *
 * The API key is read by this Node process from the repo's .env. It is never printed.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyzeFile } from "@testingtool/analyzer";
import { createWorkspace, disposeWorkspace, dockerAvailable, install, runMocha, writeFiles } from "@testingtool/sandbox";
import { describe, expect, it } from "vitest";
import { assembleTestFile, GeminiClient, Generator, pickFlashLite } from "./index.ts";

const REPO = path.resolve(import.meta.dirname, "../../..");
const ENV_FILE = path.join(REPO, ".env");
const LIVE = process.env["TT_LIVE"] === "1";
if (LIVE && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

// The sample from the UI, with its real bug: a negative discount is not rejected.
const PRICING = `/**
 * Apply a percentage discount to a price.
 * @param {number} price  Price in rupees, must be 0 or more.
 * @param {number} pct    Discount percent, from 0 to 100.
 * @returns {number} The discounted price, rounded to 2 decimals.
 * @throws {RangeError} If pct is outside 0–100.
 */
function applyDiscount(price, pct) {
  if (pct > 100) throw new RangeError("pct must be 0–100");
  return Math.round(price * (1 - pct / 100) * 100) / 100;
}

/**
 * Total of a cart: the sum of price × qty for each line.
 * @param {{ price: number, qty: number }[]} items
 */
function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

module.exports = { applyDiscount, cartTotal };
`;

describe.skipIf(!LIVE || !process.env["GEMINI_API_KEY"])("live Gemini call (TT_LIVE=1)", () => {
  it("writes tests for pricing.js that run in the sandbox", async () => {
    const client = new GeminiClient();
    const models = await client.listModels();
    const model = process.env["GEMINI_MODEL"] || pickFlashLite(models);
    expect(model, `no Flash-Lite/Flash model among: ${models.join(", ")}`).toBeTruthy();

    const generator = new Generator({
      client,
      model: model!,
      cacheDir: path.join(REPO, ".cache", "llm"),
      dailyCallLimit: Number(process.env["GEMINI_DAILY_CALL_LIMIT"] || 400),
      maxCallsPerRun: 3,
    });
    const units = analyzeFile("pricing.js", PRICING);
    const tests = await generator.writeTests({ fileName: "pricing.js", source: PRICING, units, uncoveredLines: [], existingTestNames: [], maxTests: 6 });
    expect(tests.length).toBeGreaterThan(0);

    console.log(`[live] model ${model}; ${tests.length} tests; usage ${JSON.stringify(generator.usage)}; calls today ${generator.dailyCallsUsed()}`);
    for (const t of tests) console.log(`[live] test "${t.name}":\n${t.body}`);

    if (!dockerAvailable()) return;
    const dir = mkdtempSync(path.join(tmpdir(), "tt-live-"));
    writeFileSync(path.join(dir, "pricing.js"), PRICING);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "live", version: "1.0.0", devDependencies: { mocha: "11.8.0" } }));
    const ws = await createWorkspace({ image: "node:22-slim", sourceDir: dir });
    try {
      const file = assembleTestFile("pricing.js", tests);
      await writeFiles(ws, { [file.path]: file.content });
      expect((await install(ws, { trust: "user" })).ok).toBe(true);
      const run = await runMocha(ws, { mochaArgs: ["tt-tests/"] });
      expect(run.reportFound, run.stderrTail).toBe(true);
      expect(run.cases.length).toBe(tests.length);
      for (const c of run.cases) console.log(`[live] ${c.outcome.padEnd(7)} ${c.title}${c.message ? `  →  ${c.message.split("\n")[0]}` : ""}`);
    } finally {
      await disposeWorkspace(ws);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
