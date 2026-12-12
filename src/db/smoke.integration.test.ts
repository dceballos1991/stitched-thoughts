import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";

// Placeholder harness proof (plan 01). Plan 02a replaces this file when the
// schema lands. Skipped under the unit config (no DATABASE_URL there).
const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

describeDb("db smoke (plan 01 placeholder)", () => {
  it("app_runtime can round-trip select 1 via DATABASE_URL", async () => {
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

  it("owner can round-trip select 1 via DATABASE_MIGRATION_URL", async () => {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_MIGRATION_URL is required");
    const client = createDbClient(url);
    try {
      const rows = await client.sql<{ n: number }[]>`select 1 as n`;
      expect(rows[0]?.n).toBe(1);
    } finally {
      await client.sql.end();
    }
  });
});
