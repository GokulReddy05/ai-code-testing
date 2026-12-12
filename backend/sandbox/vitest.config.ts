import { defineConfig } from "vitest/config";

// Docker tests start real containers (and may install packages), so they need generous time limits.
export default defineConfig({
  test: {
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
