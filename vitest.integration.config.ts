import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Integration config (plan 01, E28): discovery only. The ephemeral cluster is
// booted by scripts/run-db-tests.ts (test:db), never by vitest global setup.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: [
      "src/**/*.integration.test.ts",
      "tests/**/*.integration.test.ts",
    ],
    testTimeout: 30_000,
  },
});
