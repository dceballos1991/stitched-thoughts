import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";

// D-44/R14: a preview branch is created from the schema-only template
// and must hold zero production rows before CI seeds fixtures. This
// assertion runs in CI as the branch owner (DATABASE_MIGRATION_URL,
// CI-only; app_runtime holds no grant on restricted.* reads). It
// prints table names and counts only — never row contents.
export const PROD_ROW_TABLES = [
  "writer_profiles",
  '"user"',
  '"session"',
  '"account"',
  '"verification"',
  "passkey",
  "restricted.author_links",
  "restricted.hand_links",
  "restricted.reveal_audit",
  "restricted.reveal_hmac_key",
] as const;

export interface ProdRowViolation {
  table: string;
  count: number;
}

export async function findProdRowViolations(
  sql: Sql,
): Promise<ProdRowViolation[]> {
  const violations: ProdRowViolation[] = [];
  for (const table of PROD_ROW_TABLES) {
    const rows = (await sql.unsafe(
      `SELECT count(*)::int AS n FROM ${table}`,
    )) as unknown as { n: number }[];
    const count = rows[0]?.n ?? 0;
    if (count > 0) {
      violations.push({ table, count });
    }
  }
  return violations;
}

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "DATABASE_MIGRATION_URL (or DATABASE_URL) is required. Run with the preview branch owner URL in CI only (see docs/DEPLOY.md).",
    );
  }
  return url;
}

async function main(): Promise<void> {
  const sql = postgres(ownerUrl(), { max: 1, onnotice: () => {} });
  try {
    const violations = await findProdRowViolations(sql);
    if (violations.length > 0) {
      for (const violation of violations) {
        console.error(
          `assert-no-prod-rows: ${violation.table} holds ${violation.count} row(s)`,
        );
      }
      console.error(
        "assert-no-prod-rows: FAILED — this database is not an empty schema template branch. Refusing to seed fixtures (D-44).",
      );
      process.exit(1);
    }
    console.log(
      "assert-no-prod-rows: ok (zero rows in writer/auth/restricted tables)",
    );
  } finally {
    await sql.end().catch(() => undefined);
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return fileURLToPath(import.meta.url) === resolve(entry);
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
