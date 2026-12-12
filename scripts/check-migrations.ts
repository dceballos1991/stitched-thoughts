import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

/**
 * Pre-launch (D-27): one generated baseline until go-live.
 * Delete this check when incremental migrations are allowed.
 *
 * Plan 01 state: plan 02a has not landed the baseline yet, so there is
 * nothing to check — exit 0 with a notice (fail-soft). Once a baseline
 * exists this becomes a hard gate: exactly one SQL file + one journal
 * entry, and no drift against src/db/schema.
 */
async function main(): Promise<void> {
  const appRoot = path.resolve(import.meta.dirname, "..");
  const drizzleDir = path.resolve(appRoot, "drizzle");
  const schemaIndex = path.resolve(appRoot, "src/db/schema/index.ts");

  if (!existsSync(drizzleDir) || !existsSync(schemaIndex)) {
    console.log(
      "check:migrations: no baseline yet (plan 02a lands src/db/schema + drizzle/). Skipping; the hard gate activates once they exist.",
    );
    process.exit(0);
  }

  const sqlFiles = (await readdir(drizzleDir))
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  if (sqlFiles.length === 0) {
    console.log(
      "check:migrations: drizzle/ exists but holds no baseline yet (plan 02a). Skipping.",
    );
    process.exit(0);
  }

  const journal = JSON.parse(
    await readFile(path.join(drizzleDir, "meta/_journal.json"), "utf8"),
  ) as { entries?: unknown[] };
  const entries = journal.entries?.length ?? 0;

  if (sqlFiles.length !== 1 || entries !== 1) {
    console.error(
      `Pre-launch (D-27) expects exactly one migration in drizzle/ until go-live. Found ${sqlFiles.length} SQL file(s) and ${entries} journal entry(ies)${sqlFiles.length > 0 ? `: ${sqlFiles.join(", ")}` : ""}.`,
    );
    console.error(
      "Wipe drizzle/ and re-run db:generate. Do not add an incremental migration before go-live.",
    );
    process.exit(1);
  }

  // The baseline must match src/db/schema. Generate against a copy: any new file
  // means the TS schema changed without regenerating the baseline.
  // drizzle-kit only takes an --out path relative to the app, so scratch lives in .tmp/.
  await mkdir(path.join(appRoot, ".tmp"), { recursive: true });
  const scratch = await mkdtemp(path.join(appRoot, ".tmp", "drift-"));
  let problem: string | null = null;
  try {
    await cp(drizzleDir, scratch, { recursive: true });
    const drizzleKitBin = path.join(appRoot, "node_modules/.bin/drizzle-kit");
    const generated = spawnSync(
      drizzleKitBin,
      [
        "generate",
        "--dialect=postgresql",
        "--schema=./src/db/schema/index.ts",
        `--out=${path.relative(appRoot, scratch)}`,
      ],
      { cwd: appRoot, encoding: "utf8" },
    );
    const output = `${generated.stdout ?? ""}${generated.stderr ?? ""}`;
    const after = (await readdir(scratch)).filter((name) =>
      /^\d+_.*\.sql$/.test(name),
    );
    if (generated.status !== 0 || /error/i.test(output)) {
      problem = `${output}\ndrizzle-kit generate failed while checking for drift.`;
    } else if (
      after.length !== sqlFiles.length ||
      !output.includes("No schema changes")
    ) {
      problem =
        "src/db/schema differs from the baseline. Wipe drizzle/ and re-run db:generate.";
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  if (problem) {
    console.error(problem);
    process.exit(1);
  }

  console.log(`Pre-launch baseline ok: ${sqlFiles[0]} (matches src/db/schema)`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
