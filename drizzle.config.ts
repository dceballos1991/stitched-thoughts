import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL ||
      "postgres://postgres:postgres@127.0.0.1:5432/stitched_thoughts",
  },
  verbose: true,
  strict: true,
});
