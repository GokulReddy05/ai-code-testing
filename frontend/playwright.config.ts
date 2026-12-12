import { defineConfig, devices } from "@playwright/test";

/**
 * UI tests run against the recorded sample run (mock mode), so they need no backend and use no Gemini quota.
 * MOCK_SPEED 8 plays the ~50 s sample in about 6 s.
 */
const PORT = 3100;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 375, height: 812 } } },
  ],
  webServer: {
    // A production build: no on-demand compiling, closer to what users get.
    command: `npx next build && npx next start --port ${PORT} --hostname 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { NEXT_PUBLIC_DATA: "mock", NEXT_PUBLIC_MOCK_SPEED: "8", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
