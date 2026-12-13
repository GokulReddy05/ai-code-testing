/**
 * The single door to Gemini. Every AI call in TestingTool goes through `ask()`, which:
 * 1. fingerprints the call and returns a cached answer if there is one (no call made),
 * 2. enforces this run's call budget and the daily cap (stops before Google cuts us off),
 * 3. waits and retries when Google says "too many per minute",
 * 4. checks the reply has the shape we asked for (one retry, then an error),
 * 5. records tokens and every setting, for the run manifest and the paper.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fingerprint, ResponseCache } from "./cache.ts";
import { RateLimitError, type LlmClient } from "./client.ts";
import { DailyCounter } from "./daily-counter.ts";
import { BudgetError, InvalidResponseError, QuotaError } from "./errors.ts";
import { parseRepairTest, REPAIR_TEST_ID, REPAIR_TEST_SCHEMA, repairTestPrompt, type RepairTestInput } from "./prompts/repair-test.ts";
import {
  parseWriteTests,
  WRITE_TESTS_ID,
  WRITE_TESTS_SCHEMA,
  writeTestsPrompt,
  type GeneratedTestDraft,
  type WriteTestsInput,
} from "./prompts/write-tests.ts";

/** Fixed settings per kind of call. Recorded in the manifest; changing them changes every cache key. */
export const SETTINGS = {
  "write-tests": { temperature: 0, maxOutputTokens: 8192, seed: 7 },
  "repair-test": { temperature: 0, maxOutputTokens: 2048, seed: 7 },
  // The oracle (backend/oracle): a blind expected-value prediction, then 3 independent votes.
  "predict-expected": { temperature: 0, maxOutputTokens: 1024, seed: 7 },
  "oracle-vote": { temperature: 0.7, maxOutputTokens: 1024, seed: 7 },
  // The TestPilot baseline (backend/eval/src/testpilot.ts): temperature 0, as in Schäfer et al.
  testpilot: { temperature: 0, maxOutputTokens: 2048, seed: 7 },
} as const;

export interface GeneratorOptions {
  client: LlmClient;
  model: string;
  /** Where cached answers and the daily counter live, e.g. "<repo>/.cache/llm". */
  cacheDir: string;
  /** Our own daily cap, a little under Google's limit. Undefined = no cap. */
  dailyCallLimit?: number;
  /** Live calls allowed in this run. Undefined = no limit. */
  maxCallsPerRun?: number;
  /** Max waits for "too many per minute" before giving up. */
  maxRateLimitRetries?: number;
  /** Replaceable for tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Called after every ask(), live or cached, for logs and the checkpoint. */
  onCall?: (record: CallRecord) => void;
}

export interface CallRecord {
  purpose: string;
  promptId: string;
  promptHash: string;
  key: string;
  cached: boolean;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export interface Usage {
  /** Live calls to Gemini (what costs quota). */
  calls: number;
  /** Answers served from the cache (free). */
  cachedCalls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AskRequest<T> {
  purpose: keyof typeof SETTINGS;
  promptId: string;
  prompt: { system: string; input: string };
  schema: unknown;
  parse: (raw: unknown) => T;
  /** Distinguishes independent samples of the same question (the oracle's votes). */
  sample?: number;
}

/** The installed SDK version, for the manifest. The package hides its package.json from require(), so walk up from its entry file. */
const SDK_VERSION = (() => {
  try {
    let dir = path.dirname(createRequire(import.meta.url).resolve("@google/genai"));
    for (let i = 0; i < 6; i++) {
      const file = path.join(dir, "package.json");
      if (existsSync(file)) {
        const pkg = JSON.parse(readFileSync(file, "utf8")) as { name?: string; version?: string };
        if (pkg.name === "@google/genai") return `@google/genai@${pkg.version}`;
      }
      dir = path.dirname(dir);
    }
  } catch {
    // fall through
  }
  return "@google/genai@unknown";
})();

/** Fingerprint of a prompt file's full text: any wording change shows up in the manifest. */
function promptFileHash(file: string): string {
  try {
    return fingerprint(readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8")).slice(0, 16);
  } catch {
    return "unknown";
  }
}

export const PROMPT_HASHES: Record<string, string> = {
  [WRITE_TESTS_ID]: promptFileHash("./prompts/write-tests.ts"),
  [REPAIR_TEST_ID]: promptFileHash("./prompts/repair-test.ts"),
};

/** Prompts that live in other packages (e.g. the oracle's) register their file here, so the manifest records them too. */
export function registerPromptFile(id: string, file: URL): void {
  PROMPT_HASHES[id] = promptFileHash(file.href);
}

export class Generator {
  readonly usage: Usage = { calls: 0, cachedCalls: 0, inputTokens: 0, outputTokens: 0 };
  private readonly cache: ResponseCache;
  private readonly daily: DailyCounter;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: GeneratorOptions) {
    this.cache = new ResponseCache(opts.cacheDir);
    this.daily = new DailyCounter(opts.cacheDir, opts.now);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get model(): string {
    return this.opts.model;
  }

  dailyCallsUsed(): number {
    return this.daily.used();
  }

  dailyCallsRemaining(): number | null {
    return this.opts.dailyCallLimit === undefined ? null : Math.max(0, this.opts.dailyCallLimit - this.daily.used());
  }

  async ask<T>(req: AskRequest<T>): Promise<T> {
    const settings = SETTINGS[req.purpose];
    const promptHash = PROMPT_HASHES[req.promptId] ?? "unknown";
    const key = fingerprint({
      model: this.opts.model,
      system: req.prompt.system,
      input: req.prompt.input,
      schema: req.schema,
      settings,
      sample: req.sample ?? 0,
    });
    const started = Date.now();

    const hit = this.cache.get(key);
    if (hit) {
      try {
        const value = req.parse(JSON.parse(hit.text));
        this.usage.cachedCalls++;
        this.opts.onCall?.({ purpose: req.purpose, promptId: req.promptId, promptHash, key, cached: true, inputTokens: hit.inputTokens, outputTokens: hit.outputTokens, durationMs: Date.now() - started });
        return value;
      } catch {
        // A cached answer that no longer parses (e.g. stricter validation now): ask again.
      }
    }

    let input = req.prompt.input;
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await this.liveCall({ ...req.prompt, input }, req.schema, settings, req.sample ?? 0);
      try {
        const value = req.parse(JSON.parse(reply.text));
        this.cache.set({
          key,
          model: this.opts.model,
          purpose: req.purpose,
          promptId: req.promptId,
          promptHash,
          text: reply.text,
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
          createdAt: (this.opts.now?.() ?? new Date()).toISOString(),
        });
        this.opts.onCall?.({ purpose: req.purpose, promptId: req.promptId, promptHash, key, cached: false, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, durationMs: Date.now() - started });
        return value;
      } catch (e) {
        if (attempt === 1) {
          throw new InvalidResponseError(`Gemini's reply did not match the expected shape: ${e instanceof Error ? e.message : String(e)}`, reply.text);
        }
        input = `${req.prompt.input}\n\nYour previous reply could not be used (${e instanceof Error ? e.message : "invalid"}). Reply with JSON that matches the schema exactly.`;
      }
    }
    throw new Error("unreachable");
  }

  /**
   * `sample` shifts the seed: independent samples of one question (the oracle's votes) must not
   * share a seed, or at temperature 0.7 they could come back identical and the vote means nothing.
   */
  private async liveCall(prompt: { system: string; input: string }, schema: unknown, settings: (typeof SETTINGS)[keyof typeof SETTINGS], sample: number) {
    if (this.opts.maxCallsPerRun !== undefined && this.usage.calls >= this.opts.maxCallsPerRun) {
      throw new BudgetError(`This run's budget of ${this.opts.maxCallsPerRun} AI calls is used up.`);
    }
    if (this.opts.dailyCallLimit !== undefined && this.daily.used() >= this.opts.dailyCallLimit) {
      throw new QuotaError(`Today's cap of ${this.opts.dailyCallLimit} Gemini calls is reached; the run can resume tomorrow.`);
    }
    const maxRetries = this.opts.maxRateLimitRetries ?? 3;
    for (let tries = 0; ; tries++) {
      try {
        const reply = await this.opts.client.complete({
          model: this.opts.model,
          system: prompt.system,
          input: prompt.input,
          temperature: settings.temperature,
          maxOutputTokens: settings.maxOutputTokens,
          seed: settings.seed + sample,
          schema,
        });
        this.usage.calls++;
        this.usage.inputTokens += reply.inputTokens;
        this.usage.outputTokens += reply.outputTokens;
        this.daily.add();
        return reply;
      } catch (e) {
        if (e instanceof RateLimitError && tries < maxRetries) {
          await this.sleep(e.retryAfterMs);
          continue;
        }
        throw e;
      }
    }
  }

  // ── the calls the engine makes ──────────────────────────────────

  async writeTests(input: WriteTestsInput): Promise<GeneratedTestDraft[]> {
    return this.ask({
      purpose: "write-tests",
      promptId: WRITE_TESTS_ID,
      prompt: writeTestsPrompt(input),
      schema: WRITE_TESTS_SCHEMA,
      parse: (raw) => {
        const tests = parseWriteTests(raw, input.maxTests, input.existingTestNames);
        if (tests.length === 0) throw new Error("No usable tests in the reply");
        return tests;
      },
    });
  }

  async repairTest(input: RepairTestInput): Promise<{ body: string; note: string }> {
    return this.ask({
      purpose: "repair-test",
      promptId: REPAIR_TEST_ID,
      prompt: repairTestPrompt(input),
      schema: REPAIR_TEST_SCHEMA,
      parse: parseRepairTest,
    });
  }

  /** What the run manifest records about the AI side of the run. */
  manifest() {
    return {
      model: this.opts.model,
      sdk: SDK_VERSION,
      api: "models.generateContent",
      settings: SETTINGS,
      prompts: PROMPT_HASHES,
      dailyCallLimit: this.opts.dailyCallLimit ?? null,
      maxCallsPerRun: this.opts.maxCallsPerRun ?? null,
    };
  }
}
