import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client";

// Permanent discovery proof for the `tests/**` arm of
// vitest.integration.config.ts (plan 01, E28) so plan 17's tests/redteam/
// suites are discoverable by `npm run test:db`.
const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

describeDb("harness discovery (tests/** arm)", () => {
  it("round-trips select 1 as app_runtime", async () => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required");
    const client = createDbClient(url);
    try {
      const rows = await client.sql<{ n: number }[]>`select 1 as n`;
      expect(rows[0]?.n).toBe(1);
    } finally {
      await client.sql.end();
    }
  });
});
