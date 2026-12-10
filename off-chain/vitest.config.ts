import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Devnet round trips (submit, confirm, wait for a phase to end) are slow.
    testTimeout: 600_000,
    hookTimeout: 600_000,
    // One chain, one test file at a time.
    fileParallelism: false,
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
  },
});
