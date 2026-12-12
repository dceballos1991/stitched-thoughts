import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import * as schema from "./schema";

// Pooled runtime bounds (D-28): postgres.js, no prepared statements, small pool
// per server instance. Exported so unit tests can assert the bounds, and so no
// caller re-derives them.
export const DB_POOL_OPTIONS = {
  prepare: false,
  max: 4,
  connect_timeout: 10,
  idle_timeout: 20,
} as const;

export type StitchedSchema = typeof schema;

export type StitchedDb = PostgresJsDatabase<StitchedSchema>;

export type StitchedDbClient = {
  db: StitchedDb;
  sql: Sql;
};

let sharedClient: StitchedDbClient | null = null;

export function createDbClient(databaseUrl: string): StitchedDbClient {
  const sql = postgres(databaseUrl, { ...DB_POOL_OPTIONS });

  return {
    db: drizzle(sql, { schema }),
    sql,
  };
}

export function getDatabaseUrlOrThrow(): string {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required. Set it in your environment or run `npm run test:db`.",
    );
  }

  return databaseUrl;
}

export function getDbClientFromEnv(): StitchedDbClient {
  if (sharedClient) {
    return sharedClient;
  }

  sharedClient = createDbClient(getDatabaseUrlOrThrow());
  return sharedClient;
}

// Build-safe: null when DATABASE_URL is unset (sim default, plan 01).
export const db: StitchedDb | null = process.env.DATABASE_URL?.trim()
  ? getDbClientFromEnv().db
  : null;
