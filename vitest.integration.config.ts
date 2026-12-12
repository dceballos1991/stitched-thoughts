import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Integration config (plan 01, E28): discovery only. The ephemeral cluster is
// booted by scripts/run-db-tests.ts (test:db), never by vitest global setup.
// Files run serially (plan 20 integrator): the tier-2 worker drains the
// global moderation job queue and the reveal cap is database-global, so
// parallel files claim each other's jobs/reveals mid-test on the shared
// ephemeral database. Within-file tests stay sequential as before.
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
    fileParallelism: false,
  },
});
