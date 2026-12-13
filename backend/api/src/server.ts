/**
 * Start the API:  npm run api   (http://127.0.0.1:4000, this machine only)
 * Reads GEMINI_API_KEY (and optionally GEMINI_MODEL, GEMINI_DAILY_CALL_LIMIT) from the repo's .env.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { createApp } from "./app.ts";
import { realLauncher } from "./launcher.ts";
import { RunManager } from "./runs.ts";

const REPO = path.resolve(import.meta.dirname, "../../..");
const RUNS = path.join(REPO, "runs");
const envFile = path.join(REPO, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = Number(process.env["TT_API_PORT"] || 4000);
const HOST = "127.0.0.1"; // never 0.0.0.0: the API runs code in Docker and spends the Gemini quota

const app = createApp(new RunManager(realLauncher({ repoRoot: REPO, runsDir: RUNS }), RUNS));
app.listen(PORT, HOST, () => {
  console.log(`TestingTool API on http://${HOST}:${PORT} (UI: NEXT_PUBLIC_DATA=api npm run dev:web)`);
});
