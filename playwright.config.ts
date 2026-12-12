import { defineConfig } from "@playwright/test";

// Plan 01 (E27): discovery covers e2e/14a/**, e2e/14b/**, e2e/15-gates/**,
// e2e/17-redteam/** and each other plan's e2e/<plan>/ specs.
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3100";
const externalServer = Boolean(process.env.PLAYWRIGHT_BASE_URL);
const serverEnv: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) {
    serverEnv[key] = value;
  }
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  ...(externalServer
    ? {}
    : {
        webServer: {
          command: "npm run dev -- --port 3100",
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          env: serverEnv,
        },
      }),
});
