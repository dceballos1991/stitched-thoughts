#!/usr/bin/env bash
# Weekly orphan-branch sweep (plan 16, D-44). Dry-run by default:
# prints the deletion plan and deletes nothing unless SWEEP_APPLY=1.
#
# Rules, in order:
#   protected production/template branches are never touched;
#   restore-drill-* branches are exempt from the 7-day rule and are
#     deleted only after RESTORE_DRILL_TTL_HOURS (default 48) from
#     creation, never silently collected mid-drill;
#   branches named in OPEN_PR_BRANCHES (comma/newline separated,
#     injected by the workflow) are kept while their PR is open;
#   everything else older than SWEEP_MAX_AGE_DAYS (default 7) goes.
#
# Required env: NEON_API_TOKEN, NEON_PROJECT_ID
# Optional env: SWEEP_APPLY=1, OPEN_PR_BRANCHES,
#   NEON_PRODUCTION_BRANCH_ID, NEON_TEMPLATE_BRANCH_ID,
#   NEON_TEMPLATE_BRANCH_NAME (default schema-template),
#   SWEEP_MAX_AGE_DAYS, RESTORE_DRILL_TTL_HOURS,
#   NEON_API_BASE (default https://api.neon.tech/api/v2).
set -euo pipefail

API_BASE="${NEON_API_BASE:-https://api.neon.tech/api/v2}"

require_env() {
  if [[ -z "${!1:-}" ]]; then
    echo "weekly-branch-sweep: $1 is required (see docs/DEPLOY.md)." >&2
    exit 1
  fi
}

require_env NEON_API_TOKEN
require_env NEON_PROJECT_ID
command -v curl >/dev/null 2>&1 || { echo "weekly-branch-sweep: curl is required." >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "weekly-branch-sweep: node is required (JSON parsing)." >&2; exit 1; }

PROJECT="$NEON_PROJECT_ID"
AUTH_HEADER="Authorization: Bearer $NEON_API_TOKEN"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT
BRANCHES_JSON="$WORK_DIR/branches.json"
STALE_FILE="$WORK_DIR/stale.tsv"
: > "$STALE_FILE"

curl -fsS -H "$AUTH_HEADER" "$API_BASE/projects/$PROJECT/branches" > "$BRANCHES_JSON"

APPLY="${SWEEP_APPLY:-}"
BRANCHES_JSON="$BRANCHES_JSON" STALE_FILE="$STALE_FILE" APPLY="$APPLY" node -e '
const fs = require("node:fs");
const branches = JSON.parse(fs.readFileSync(process.env.BRANCHES_JSON, "utf8")).branches || [];
const apply = process.env.APPLY === "1";
const maxAgeMs = Number(process.env.SWEEP_MAX_AGE_DAYS || "7") * 86400000;
const drillTtlMs = Number(process.env.RESTORE_DRILL_TTL_HOURS || "48") * 3600000;
const templateName = process.env.NEON_TEMPLATE_BRANCH_NAME || "schema-template";
const protectedIds = new Set(
  [process.env.NEON_PRODUCTION_BRANCH_ID, process.env.NEON_TEMPLATE_BRANCH_ID].filter(Boolean),
);
const protectedNames = new Set([templateName, "main", "production", "prod"]);
const openPr = new Set(
  (process.env.OPEN_PR_BRANCHES || "").split(/[\s,]+/).filter(Boolean),
);
const now = Date.now();
let staleCount = 0;
let keptCount = 0;
const staleLines = [];
for (const branch of branches) {
  const ageMs = now - Date.parse(branch.created_at || "");
  const ageDays = Number.isNaN(ageMs) ? "?" : (ageMs / 86400000).toFixed(1);
  let decision = null;
  if (protectedIds.has(branch.id) || protectedNames.has(branch.name)) {
    decision = ["KEEP", "protected"];
  } else if (branch.name.startsWith("restore-drill")) {
    decision = ageMs > drillTtlMs
      ? ["STALE", "restore-drill-ttl-expired"]
      : ["KEEP", "restore-drill-active"];
  } else if (openPr.has(branch.name)) {
    decision = ["KEEP", "open-pr"];
  } else if (Number.isNaN(ageMs)) {
    decision = ["KEEP", "unknown-age"];
  } else if (ageMs > maxAgeMs) {
    decision = ["STALE", "older-than-sweep-window"];
  } else {
    decision = ["KEEP", "recent"];
  }
  const [kind, reason] = decision;
  if (kind === "STALE") {
    staleCount += 1;
    staleLines.push(`${branch.id}\t${branch.name}\t${reason}`);
    console.log(`${apply ? "DELETE" : "WOULD DELETE"} name=${branch.name} id=${branch.id} reason=${reason} age_days=${ageDays}`);
  } else {
    keptCount += 1;
    console.log(`KEEP name=${branch.name} reason=${reason} age_days=${ageDays}`);
  }
}
fs.writeFileSync(process.env.STALE_FILE, staleLines.length ? staleLines.join("\n") + "\n" : "");
console.log(`sweep: ${staleCount} stale, ${keptCount} kept (${apply ? "apply" : "dry-run; set SWEEP_APPLY=1 to delete"})`);
'

if [[ "${SWEEP_APPLY:-}" == "1" ]]; then
  while IFS=$'\t' read -r branch_id branch_name reason; do
    [[ -z "${branch_id:-}" ]] && continue
    curl -fsS -X DELETE -H "$AUTH_HEADER" "$API_BASE/projects/$PROJECT/branches/$branch_id" >/dev/null
    echo "deleted name=$branch_name id=$branch_id reason=$reason"
  done < "$STALE_FILE"
fi
