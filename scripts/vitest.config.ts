import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Plan 16 script tests (separate from the app suites): run with
// `npx vitest run --config scripts/vitest.config.ts`. The preview
// workflow's script-tests job runs them on every PR. The `@` alias
// mirrors the app config: script suites may import src modules that
// themselves use `@/...` specifiers (plan 20 moderation modules).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["scripts/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
