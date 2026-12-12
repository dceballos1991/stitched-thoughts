import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

/**
 * Applies `drizzle-custom/*.sql` (things the Drizzle schema cannot express) in
 * name order, after the generated migrations. Every file must be idempotent.
 * No-ops until plan 02b creates the directory.
 */
async function main() {
  // Runs as the owner/migration role, never app_runtime.
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgres://postgres:postgres@127.0.0.1:5432/stitched_thoughts";
  const dir = path.resolve(import.meta.dirname, "../drizzle-custom");
  if (!existsSync(dir)) {
    console.log("No drizzle-custom/ yet; nothing to apply.");
    return;
  }
  const files = (await readdir(dir))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  if (files.length === 0) {
    console.log("No drizzle-custom/*.sql files; nothing to apply.");
    return;
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    for (const file of files) {
      await sql.unsafe(await readFile(path.join(dir, file), "utf8"));
      console.log(`Applied drizzle-custom/${file}`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
