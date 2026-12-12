#!/usr/bin/env bash
# Apply the baseline migration + drizzle-custom SQL to a preview
# branch (plan 16, R14). Runs in CI only with the branch owner URL:
# DATABASE_MIGRATION_URL is required and there is deliberately no
# DATABASE_URL fallback, so a runtime credential can never silently
# stand in for the owner during migration. Idempotent: drizzle-kit
# tracks the generated baseline and every drizzle-custom file is
# written to re-apply safely, so re-running on an existing preview
# branch is a no-op. The branch is normally created from the
# already-migrated schema template; this step catches template drift.
set -euo pipefail

if [[ -z "${DATABASE_MIGRATION_URL:-}" ]]; then
  echo "preview-migrate: DATABASE_MIGRATION_URL is required (CI-only owner URL, never Vercel preview runtime env)." >&2
  exit 1
fi

cd "$(dirname "$0")/.."
npm run db:migrate
echo "preview-migrate: ok"
