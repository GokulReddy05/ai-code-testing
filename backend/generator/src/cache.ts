/**
 * On-disk response cache: one JSON file per call, named by the call's fingerprint.
 * Asking the same question again costs no call. Publishing this folder lets anyone
 * replay the whole evaluation without an API key.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface CachedCall {
  key: string;
  model: string;
  purpose: string;
  promptId: string;
  promptHash: string;
  text: string;
  inputTokens: number;
  outputTokens: number;
  createdAt: string;
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export class ResponseCache {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private file(key: string): string {
    return path.join(this.dir, `${key}.json`);
  }

  get(key: string): CachedCall | null {
    try {
      return JSON.parse(readFileSync(this.file(key), "utf8")) as CachedCall;
    } catch {
      return null;
    }
  }

  set(entry: CachedCall): void {
    // Write then rename, so a crash never leaves half a file that would later be read as a cache hit.
    const tmp = `${this.file(entry.key)}.tmp`;
    writeFileSync(tmp, JSON.stringify(entry, null, 2));
    renameSync(tmp, this.file(entry.key));
  }
}
