import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type TestDbStartPayload = {
  databaseUrl: string;
  appDatabaseUrl: string;
  stopCommand: string;
  clusterDir: string;
};

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, "..");

// True once plan 02a has generated the single baseline. Before that the
// harness still boots and runs integration tests against an empty database.
function hasBaselineMigration(): boolean {
  const drizzleDir = resolve(appRoot, "drizzle");
  if (!existsSync(drizzleDir)) {
    return false;
  }
  return readdirSync(drizzleDir).some((name) => /^\d+_.*\.sql$/.test(name));
}

function runCommand(
  command: string[],
  env?: Record<string, string | undefined>,
) {
  const result = spawnSync(command[0], command.slice(1), {
    cwd: appRoot,
    env: env as NodeJS.ProcessEnv | undefined,
    stdio: "inherit",
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `Command failed (${result.status}): ${command.join(" ")}`,
    );
  }
}

function startTestDatabase(): TestDbStartPayload {
  const result = spawnSync(
    "bash",
    ["scripts/test-db.sh", "start", "--json"],
    {
      cwd: appRoot,
      encoding: "utf8",
      env: process.env,
    },
  );

  if (result.status !== 0) {
    throw new Error("Failed to start temporary postgres cluster.");
  }

  const payload = (result.stdout ?? "").trim();
  return JSON.parse(payload) as TestDbStartPayload;
}

function stopTestDatabase(clusterDir: string) {
  spawnSync("bash", ["scripts/test-db.sh", "stop", clusterDir], {
    cwd: appRoot,
    env: process.env,
    stdio: "inherit",
  });
}

function runMigrations(env: Record<string, string | undefined>) {
  if (!hasBaselineMigration()) {
    console.log(
      "No drizzle baseline yet (plan 02a lands it); skipping migrate, applying custom SQL only.",
    );
    runCommand(["npx", "tsx", "scripts/apply-custom-sql.ts"], env);
    return;
  }
  runCommand(["npm", "run", "db:migrate"], env);
}

function runIntegrationTests(env: Record<string, string | undefined>) {
  runCommand(
    [
      "npx",
      "vitest",
      "run",
      "--config",
      "vitest.integration.config.ts",
    ],
    env,
  );
}

function main() {
  const externalUrl = process.env.DATABASE_URL?.trim();
  if (externalUrl) {
    console.log("Using external DATABASE_URL.");
    const env = {
      ...process.env,
      DATABASE_URL: externalUrl,
    };
    runMigrations(env);
    runIntegrationTests(env);
    return;
  }

  const started = startTestDatabase();
  // Migrations run as the owner role; tests connect as app_runtime (no ownership).
  const migrateEnv = {
    ...process.env,
    DATABASE_URL: started.databaseUrl,
    DATABASE_MIGRATION_URL: started.databaseUrl,
  };
  const testEnv = {
    ...process.env,
    DATABASE_URL: started.appDatabaseUrl,
    DATABASE_MIGRATION_URL: started.databaseUrl,
  };

  console.log(`Using DATABASE_URL=${started.appDatabaseUrl} (app_runtime)`);
  console.log(`Migrating as ${started.databaseUrl}`);
  console.log(`Stop command: ${started.stopCommand}`);

  try {
    runMigrations(migrateEnv);
    runIntegrationTests(testEnv);
  } finally {
    stopTestDatabase(started.clusterDir);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
