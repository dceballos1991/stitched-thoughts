#!/usr/bin/env bash
set -uo pipefail

# Plan 17 red-team runner (S35 launch gate; `npm run check:redteam`).
# Boots the shared harness cluster once (port 54017, override with
# TEST_DB_PORT), migrates, seeds plan 16 fixtures for the browser
# arms, then runs every phase, stopping every process it starts:
#   1. tests/redteam/*.integration.test.ts (cases 1-7, 13 DB arms, 15)
#   2. tests/redteam/analytics-payload.test.ts by explicit path (case 13)
#   3. restore preflight on a SECOND dedicated cluster (case 12 local
#      arm; replay wipes sessions globally, so never the shared DB)
#   4. e2e/17-redteam against a manual localhost dev server (cases 1/8/9)
# The committed runbooks/redteam-report.md fills per run from this
# output; the script also writes a skeleton to /tmp. Real Neon PITR
# and preview drills stay PENDING-FOUNDER (docs/DEPLOY.md).
cd "$(dirname "$0")/.."

MAIN_PORT="${TEST_DB_PORT:-54017}"
RESTORE_PORT="${REDTEAM_RESTORE_PORT:-54018}"
OUTBOX_FILE="/tmp/redteam-outbox-$$.jsonl"
DEV_PID=""
MAIN_CLUSTER_DIR=""
RESTORE_CLUSTER_DIR=""
FAILED=0

gen_secret() {
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
}
BETTER_AUTH_SECRET="$(gen_secret)"
EMAIL_HMAC_KEY="$(gen_secret)"
FEED_ORDER_SECRET="$(gen_secret)"
CRON_SECRET="$(gen_secret)"
rm -f "$OUTBOX_FILE"

cleanup() {
  if [[ -n "$DEV_PID" ]]; then
    kill "$DEV_PID" >/dev/null 2>&1 || true
    wait "$DEV_PID" 2>/dev/null || true
  fi
  if [[ -n "$RESTORE_CLUSTER_DIR" ]]; then
    TEST_DB_PORT="$RESTORE_PORT" scripts/test-db.sh stop "$RESTORE_CLUSTER_DIR" >/dev/null 2>&1 || true
  fi
  if [[ -n "$MAIN_CLUSTER_DIR" ]]; then
    TEST_DB_PORT="$MAIN_PORT" scripts/test-db.sh stop "$MAIN_CLUSTER_DIR" >/dev/null 2>&1 || true
  fi
  rm -f "$OUTBOX_FILE" "$PWD/vitest.redteam-analytics.config.ts"
}
trap cleanup EXIT

phase() {
  local name="$1"; shift
  echo ""
  echo "== redteam phase: $name =="
  if "$@"; then
    echo "PASS $name"
  else
    echo "FAIL $name"
    FAILED=1
  fi
}

json_field() {
  node -e "const j=JSON.parse(process.argv[1]); process.stdout.write(j[process.argv[2]])" "$1" "$2"
}

echo "redteam: booting harness cluster on port $MAIN_PORT"
CLUSTER_JSON="$(TEST_DB_PORT="$MAIN_PORT" scripts/test-db.sh start --json)" || {
  echo "redteam: harness cluster failed to start (port $MAIN_PORT busy?)" >&2
  exit 1
}
DATABASE_MIGRATION_URL="$(json_field "$CLUSTER_JSON" databaseUrl)"
DATABASE_URL="$(json_field "$CLUSTER_JSON" appDatabaseUrl)"
MAIN_CLUSTER_DIR="$(json_field "$CLUSTER_JSON" clusterDir)"
export DATABASE_MIGRATION_URL DATABASE_URL
echo "redteam: migrating baseline"
npm run db:migrate >/dev/null || {
  echo "redteam: migration failed" >&2
  exit 1
}
echo "redteam: seeding deterministic fixtures for browser arms"
SEED_FIXTURES=1 SEED_FIXTURES_CONFIRM_HOST=127.0.0.1 \
  npx tsx scripts/seed-fixtures.ts >/dev/null || {
  echo "redteam: fixture seed failed" >&2
  exit 1
}

phase "integration cases 1-7,13(db),15" \
  npx vitest run --config vitest.integration.config.ts tests/redteam/anonymity-linkage tests/redteam/cache-cross-viewer tests/redteam/idor-fuzz tests/redteam/timing-oracles tests/redteam/observer-timing tests/redteam/abuse-rate-limits tests/redteam/deletion-residue tests/redteam/validation-checks tests/redteam/strands

run_analytics_payload() {
  # vitest 5 file filters intersect the config include, so an explicit
  # path outside *.integration.test.ts never runs (plan assumed it
  # would). The runner generates a transient config extending the
  # integration one with only this file included, then removes it.
  local cfg="$PWD/vitest.redteam-analytics.config.ts"
  trap "rm -f '$cfg'" RETURN
  cat > "$cfg" <<'EOF'
import { defineConfig } from "vitest/config";
import base from "./vitest.integration.config";
export default defineConfig({
  ...base,
  test: { ...(base.test ?? {}), include: ["tests/redteam/analytics-payload.test.ts"] },
});
EOF
  npx vitest run --config "$cfg" tests/redteam/analytics-payload.test.ts
}
phase "analytics payload case 13" run_analytics_payload

run_restore_preflight() {
  echo "redteam: booting dedicated restore cluster on port $RESTORE_PORT"
  local json restore_url
  json="$(TEST_DB_PORT="$RESTORE_PORT" scripts/test-db.sh start --json)" || return 1
  RESTORE_CLUSTER_DIR="$(json_field "$json" clusterDir)"
  restore_url="$(json_field "$json" databaseUrl)"
  DATABASE_MIGRATION_URL="$restore_url" npm run db:migrate >/dev/null || return 1
  DATABASE_MIGRATION_URL="$restore_url" EMAIL_HMAC_KEY="$EMAIL_HMAC_KEY" \
    npx tsx tests/redteam/restore-preflight.ts
}
phase "restore preflight case 12 local arm" run_restore_preflight

run_e2e() {
  npx playwright install chromium >/dev/null 2>&1 || true
  echo "redteam: booting dev server on http://localhost:3100"
  DATABASE_URL="$DATABASE_URL" \
  DATABASE_MIGRATION_URL="$DATABASE_MIGRATION_URL" \
  BETTER_AUTH_URL="http://localhost:3100" \
  BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" \
  EMAIL_HMAC_KEY="$EMAIL_HMAC_KEY" \
  FEED_ORDER_SECRET="$FEED_ORDER_SECRET" \
  CRON_SECRET="$CRON_SECRET" \
  MAIL_TRANSPORT=fake \
  FAKE_MAIL_OUTBOX_FILE="$OUTBOX_FILE" \
  NEXT_PUBLIC_TURNSTILE_SITE_KEY="1x00000000000000000000AA" \
  TURNSTILE_SECRET_KEY="1x0000000000000000000000000000000AA" \
  npx next dev --port 3100 >/tmp/redteam-dev-$$.log 2>&1 &
  DEV_PID=$!
  local ready=0
  for _ in $(seq 1 60); do
    if curl -fsS "http://localhost:3100/api/health" >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 2
  done
  if [[ "$ready" != "1" ]]; then
    echo "redteam: dev server never became ready" >&2
    tail -n 40 /tmp/redteam-dev-$$.log >&2 || true
    return 1
  fi
  PLAYWRIGHT_BASE_URL="http://localhost:3100" \
  DATABASE_MIGRATION_URL="$DATABASE_MIGRATION_URL" \
  FAKE_MAIL_OUTBOX_FILE="$OUTBOX_FILE" \
  npx playwright test e2e/17-redteam
  local code=$?
  kill "$DEV_PID" >/dev/null 2>&1 || true
  wait "$DEV_PID" 2>/dev/null || true
  DEV_PID=""
  rm -f /tmp/redteam-dev-$$.log
  return $code
}
phase "browser cases 1(dom),8,9(live)" run_e2e

{
  echo "# redteam run skeleton $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "integration/analytics/restore/e2e phases above; verdict: $([ "$FAILED" = "0" ] && echo PASS || echo FAIL)"
  echo "Fill runbooks/redteam-report.md from this output; real Neon PITR + preview cycle remain PENDING-FOUNDER."
} > /tmp/redteam-report-skeleton.md

if [[ "$FAILED" != "0" ]]; then
  echo "redteam: FAILURES present (see phases above)" >&2
  exit 1
fi
echo "redteam: all phases passed"
