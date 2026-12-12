import { defineConfig } from "vitest/config";

// Plan 16 script tests (separate from the app suites): run with
// `npx vitest run --config scripts/vitest.config.ts`. The preview
// workflow's script-tests job runs them on every PR.
export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
