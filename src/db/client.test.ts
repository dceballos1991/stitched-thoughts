import { afterAll, describe, expect, it } from "vitest";
import { createDbClient, DB_POOL_OPTIONS, db } from "./client";

describe("DB_POOL_OPTIONS", () => {
  it("pins postgres.js pool bounds (D-28)", () => {
    expect(DB_POOL_OPTIONS.prepare).toBe(false);
    expect(DB_POOL_OPTIONS.max).toBe(4);
    expect(DB_POOL_OPTIONS.connect_timeout).toBeGreaterThan(0);
    expect(DB_POOL_OPTIONS.idle_timeout).toBeGreaterThan(0);
  });
});

describe("createDbClient", () => {
  it("returns db and sql handles", async () => {
    const client = createDbClient(
      "postgres://app_runtime:local-only@127.0.0.1:5432/stitched_thoughts",
    );
    expect(client.db).toBeDefined();
    expect(client.sql).toBeDefined();
    await client.sql.end();
  });
});

describe("db (build-safe export)", () => {
  it("is null when DATABASE_URL is unset at import", () => {
    if (!process.env.DATABASE_URL) {
      expect(db).toBeNull();
    }
  });

  afterAll(() => {
    // no connections are opened by the null-db path
  });
});
