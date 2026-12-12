/**
 * Counts live Gemini calls per day, in Google's own day (Pacific time, when the free-tier quota resets),
 * so we can stop just under the limit instead of being cut off.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export function pacificDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now); // YYYY-MM-DD
}

export class DailyCounter {
  constructor(
    private readonly dir: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    mkdirSync(dir, { recursive: true });
  }

  private file(): string {
    return path.join(this.dir, `calls-${pacificDay(this.now())}.json`);
  }

  used(): number {
    try {
      return (JSON.parse(readFileSync(this.file(), "utf8")) as { calls: number }).calls;
    } catch {
      return 0;
    }
  }

  add(n = 1): number {
    const calls = this.used() + n;
    writeFileSync(this.file(), JSON.stringify({ day: pacificDay(this.now()), calls }));
    return calls;
  }
}
