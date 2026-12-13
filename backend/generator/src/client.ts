/**
 * The thin layer that actually talks to Gemini. Everything else talks to the LlmClient
 * interface, so tests use a fake client: no network, no quota.
 *
 * We use `models.generateContent`, not the newer Interactions API: in the Interactions API
 * `temperature` is deprecated, and our method depends on it (0 for writing tests,
 * 0.7 for the oracle's independent votes). generateContent is fully supported and keeps
 * temperature and seed.
 */
import { ApiError, GoogleGenAI } from "@google/genai";
import { QuotaError } from "./errors.ts";

export interface LlmRequest {
  model: string;
  system: string;
  input: string;
  temperature: number;
  maxOutputTokens: number;
  seed?: number;
  /** JSON Schema the reply must follow. */
  schema?: unknown;
}

export interface LlmReply {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmReply>;
}

/** Too many requests per MINUTE: worth waiting and retrying (unlike the daily quota). */
export class RateLimitError extends Error {
  override name = "RateLimitError";
  constructor(
    message: string,
    readonly retryAfterMs: number,
  ) {
    super(message);
  }
}

/**
 * Sort a 429 into "wait a bit" (per-minute limit) or "stop for today" (daily quota).
 * Exported for unit tests.
 */
export function classifyRateLimit(message: string): QuotaError | RateLimitError {
  if (/per[\s_-]?day|PerDay|daily/i.test(message)) return new QuotaError(`Gemini daily quota reached: ${message.slice(0, 300)}`);
  const m = /retry(?:Delay|[\s_-]?in)?["':\s]+(\d+(?:\.\d+)?)s/i.exec(message);
  const seconds = m ? Number(m[1]) : 20;
  return new RateLimitError(`Gemini rate limit: ${message.slice(0, 200)}`, Math.ceil(seconds * 1000) + 500);
}

export class GeminiClient implements LlmClient {
  private readonly ai: GoogleGenAI;

  /** Reads GEMINI_API_KEY from the environment. The key is never logged or passed on. */
  constructor(apiKey = process.env["GEMINI_API_KEY"]) {
    if (!apiKey) throw new Error("GEMINI_API_KEY is not set. Put it in .env (never commit that file).");
    this.ai = new GoogleGenAI({ apiKey });
  }

  async complete(req: LlmRequest): Promise<LlmReply> {
    try {
      const res = await this.ai.models.generateContent({
        model: req.model,
        contents: req.input,
        config: {
          systemInstruction: req.system,
          temperature: req.temperature,
          maxOutputTokens: req.maxOutputTokens,
          ...(req.seed !== undefined ? { seed: req.seed } : {}),
          ...(req.schema !== undefined ? { responseMimeType: "application/json", responseJsonSchema: req.schema } : {}),
        },
      });
      return {
        text: res.text ?? "",
        inputTokens: res.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0),
      };
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) throw classifyRateLimit(e.message);
      // 500/503: Gemini is overloaded for a moment ("high demand"). Wait and retry, like a per-minute limit.
      if (e instanceof ApiError && (e.status === 503 || e.status === 500)) throw new RateLimitError(`Gemini unavailable: ${e.message.slice(0, 200)}`, 30_000);
      throw e;
    }
  }

  /** Model ids this key can call, e.g. ["gemini-…-flash-lite", …]. */
  async listModels(): Promise<string[]> {
    const ids: string[] = [];
    const pager = await this.ai.models.list();
    for await (const m of pager) if (m.name) ids.push(m.name.replace(/^models\//, ""));
    return ids;
  }
}

/** The newest-looking Flash-Lite model in a list (falls back to any Flash). */
export function pickFlashLite(ids: readonly string[]): string | undefined {
  const usable = ids.filter((id) => !/tts|image|embedding|audio|live|preview-tts/i.test(id));
  const score = (id: string) => {
    const v = /(\d+(?:\.\d+)?)/.exec(id);
    return (v ? Number(v[1]) : 0) - (/preview|exp/i.test(id) ? 0.01 : 0);
  };
  const best = (list: string[]) => [...list].sort((a, b) => score(b) - score(a))[0];
  return best(usable.filter((id) => /flash-lite/i.test(id))) ?? best(usable.filter((id) => /flash/i.test(id)));
}
