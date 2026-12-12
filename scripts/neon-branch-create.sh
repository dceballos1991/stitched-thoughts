#!/usr/bin/env bash
# Create a Neon branch from the schema-only template (or reuse the
# branch with the same name) and fetch its connection strings.
# Plan 16 / D-44: previews hold runtime credentials only. The owner
# connection string is fetched only when NEON_OWNER_ROLE_NAME is set
# and is delivered through GITHUB_OUTPUT (masked) or a 0600 file —
# never printed to stdout by default.
#
# Required env: NEON_API_TOKEN, NEON_PROJECT_ID, BRANCH_NAME
# Optional env: NEON_TEMPLATE_BRANCH_ID (parent when PARENT_BRANCH_ID
#   is unset), PARENT_BRANCH_ID, NEON_OWNER_ROLE_NAME (for example
#   neondb_owner), CONNECTION_STRING_OUT (0600 file for the runtime
#   URI), NEON_API_BASE (default https://api.neon.tech/api/v2).
set -euo pipefail

API_BASE="${NEON_API_BASE:-https://api.neon.tech/api/v2}"

require_env() {
  if [[ -z "${!1:-}" ]]; then
    echo "neon-branch-create: $1 is required (see docs/DEPLOY.md)." >&2
    exit 1
  fi
}

require_env NEON_API_TOKEN
require_env NEON_PROJECT_ID
require_env BRANCH_NAME
command -v curl >/dev/null 2>&1 || { echo "neon-branch-create: curl is required." >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "neon-branch-create: node is required (JSON parsing)." >&2; exit 1; }

PARENT_BRANCH_ID="${PARENT_BRANCH_ID:-${NEON_TEMPLATE_BRANCH_ID:-}}"
PROJECT="$NEON_PROJECT_ID"
AUTH_HEADER="Authorization: Bearer $NEON_API_TOKEN"

api_get() {
  curl -fsS -H "$AUTH_HEADER" "$1"
}

branch_id_by_name() {
  api_get "$API_BASE/projects/$PROJECT/branches" | BRANCH_NAME="$BRANCH_NAME" node -e '
let data = "";
process.stdin.on("data", (chunk) => { data += chunk; });
process.stdin.on("end", () => {
  const branches = JSON.parse(data).branches || [];
  const found = branches.find((b) => b.name === process.env.BRANCH_NAME);
  if (found) process.stdout.write(found.id);
});
'
}

connection_uri() {
  local branch_id="$1" role_name="$2"
  api_get "$API_BASE/projects/$PROJECT/connection_uri?branch_id=$branch_id&role_name=$role_name" \
    | node -e '
let data = "";
process.stdin.on("data", (chunk) => { data += chunk; });
process.stdin.on("end", () => { process.stdout.write(JSON.parse(data).uri || ""); });
'
}

BRANCH_ID="$(branch_id_by_name)"
CREATED="false"
if [[ -z "$BRANCH_ID" ]]; then
  if [[ -z "$PARENT_BRANCH_ID" ]]; then
    echo "neon-branch-create: set NEON_TEMPLATE_BRANCH_ID (schema template branch) or PARENT_BRANCH_ID." >&2
    exit 1
  fi
  CREATE_BODY="$(BRANCH_NAME="$BRANCH_NAME" PARENT_BRANCH_ID="$PARENT_BRANCH_ID" node -e '
process.stdout.write(JSON.stringify({
  branch: { name: process.env.BRANCH_NAME, parent_id: process.env.PARENT_BRANCH_ID },
}));
')"
  CREATE_RESPONSE="$(curl -fsS -X POST -H "$AUTH_HEADER" -H "Content-Type: application/json" \
    -d "$CREATE_BODY" "$API_BASE/projects/$PROJECT/branches")"
  BRANCH_ID="$(printf '%s' "$CREATE_RESPONSE" | node -e '
let data = "";
process.stdin.on("data", (chunk) => { data += chunk; });
process.stdin.on("end", () => { process.stdout.write(JSON.parse(data).branch?.id || ""); });
')"
  if [[ -z "$BRANCH_ID" ]]; then
    echo "neon-branch-create: Neon did not return a branch id." >&2
    exit 1
  fi
  CREATED="true"
fi

RUNTIME_URI="$(connection_uri "$BRANCH_ID" "app_runtime")"
if [[ -z "$RUNTIME_URI" ]]; then
  echo "neon-branch-create: Neon returned no app_runtime connection string." >&2
  exit 1
fi

OWNER_URI=""
if [[ -n "${NEON_OWNER_ROLE_NAME:-}" ]]; then
  OWNER_URI="$(connection_uri "$BRANCH_ID" "$NEON_OWNER_ROLE_NAME")"
fi

echo "branch_id=$BRANCH_ID"
echo "created=$CREATED"

if [[ -n "${CONNECTION_STRING_OUT:-}" ]]; then
  printf '%s\n' "$RUNTIME_URI" > "$CONNECTION_STRING_OUT"
  chmod 600 "$CONNECTION_STRING_OUT"
  echo "runtime connection string written to $CONNECTION_STRING_OUT (0600)"
fi

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "::add-mask::$RUNTIME_URI"
  {
    echo "branch_id=$BRANCH_ID"
    echo "created=$CREATED"
    echo "database_url=$RUNTIME_URI"
  } >> "$GITHUB_OUTPUT"
  if [[ -n "$OWNER_URI" ]]; then
    echo "::add-mask::$OWNER_URI"
    echo "owner_database_url=$OWNER_URI" >> "$GITHUB_OUTPUT"
  fi
fi
