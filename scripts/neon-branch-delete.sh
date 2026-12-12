#!/usr/bin/env bash
# Delete one Neon branch by id or exact name. Idempotent: a missing
# branch exits 0. Refuses the production and schema-template
# branches (by id env or protected name) so a stray sweep or manual
# call can never drop the branches previews are cloned from.
#
# Usage: neon-branch-delete.sh <branch-id-or-name> [--dry-run]
# Required env: NEON_API_TOKEN, NEON_PROJECT_ID
# Optional env: NEON_PRODUCTION_BRANCH_ID, NEON_TEMPLATE_BRANCH_ID,
#   NEON_TEMPLATE_BRANCH_NAME (default schema-template),
#   NEON_API_BASE (default https://api.neon.tech/api/v2).
set -euo pipefail

API_BASE="${NEON_API_BASE:-https://api.neon.tech/api/v2}"
TEMPLATE_NAME="${NEON_TEMPLATE_BRANCH_NAME:-schema-template}"

require_env() {
  if [[ -z "${!1:-}" ]]; then
    echo "neon-branch-delete: $1 is required (see docs/DEPLOY.md)." >&2
    exit 1
  fi
}

require_env NEON_API_TOKEN
require_env NEON_PROJECT_ID
command -v curl >/dev/null 2>&1 || { echo "neon-branch-delete: curl is required." >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "neon-branch-delete: node is required (JSON parsing)." >&2; exit 1; }

TARGET=""
DRY_RUN="false"
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN="true" ;;
    *) TARGET="$arg" ;;
  esac
done
if [[ -z "$TARGET" ]]; then
  echo "Usage: neon-branch-delete.sh <branch-id-or-name> [--dry-run]" >&2
  exit 1
fi

PROJECT="$NEON_PROJECT_ID"
AUTH_HEADER="Authorization: Bearer $NEON_API_TOKEN"

RESOLVED="$(curl -fsS -H "$AUTH_HEADER" "$API_BASE/projects/$PROJECT/branches" \
  | TARGET="$TARGET" node -e '
let data = "";
process.stdin.on("data", (chunk) => { data += chunk; });
process.stdin.on("end", () => {
  const branches = JSON.parse(data).branches || [];
  const target = process.env.TARGET;
  const found = branches.find((b) => b.id === target || b.name === target);
  if (found) process.stdout.write(`${found.id}\t${found.name}`);
});
')"

if [[ -z "$RESOLVED" ]]; then
  echo "branch not found (already deleted): $TARGET"
  exit 0
fi

BRANCH_ID="${RESOLVED%%$'\t'*}"
BRANCH_NAME="${RESOLVED#*$'\t'}"

is_protected_name() {
  case "$1" in
    "$TEMPLATE_NAME" | main | production | prod) return 0 ;;
    *) return 1 ;;
  esac
}

if [[ -n "${NEON_PRODUCTION_BRANCH_ID:-}" && "$BRANCH_ID" == "$NEON_PRODUCTION_BRANCH_ID" ]]; then
  echo "neon-branch-delete: refusing to delete the production branch." >&2
  exit 2
fi
if [[ -n "${NEON_TEMPLATE_BRANCH_ID:-}" && "$BRANCH_ID" == "$NEON_TEMPLATE_BRANCH_ID" ]]; then
  echo "neon-branch-delete: refusing to delete the schema template branch." >&2
  exit 2
fi
if is_protected_name "$BRANCH_NAME"; then
  echo "neon-branch-delete: refusing to delete protected branch name: $BRANCH_NAME" >&2
  exit 2
fi

if [[ "$DRY_RUN" == "true" ]]; then
  echo "would delete branch name=$BRANCH_NAME id=$BRANCH_ID (dry-run)"
  exit 0
fi

curl -fsS -X DELETE -H "$AUTH_HEADER" "$API_BASE/projects/$PROJECT/branches/$BRANCH_ID" >/dev/null
echo "deleted branch name=$BRANCH_NAME id=$BRANCH_ID"
