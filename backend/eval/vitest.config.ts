import { defineConfig } from "vitest/config";

// The Docker labelling test installs a whole BugsJS project, so it needs generous time limits.
export default defineConfig({
  test: {
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
