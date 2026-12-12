#!/usr/bin/env bash
set -euo pipefail

# Postgres binaries are discovered via `pg_config --bindir` (never a hardcoded
# path, E28), falling back to PATH lookup.
PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"

resolve_bin() {
  local name="$1"
  if [[ -n "$PG_BINDIR" && -x "$PG_BINDIR/$name" ]]; then
    echo "$PG_BINDIR/$name"
  elif command -v "$name" >/dev/null 2>&1; then
    command -v "$name"
  elif [[ -x "/usr/bin/$name" ]]; then
    echo "/usr/bin/$name"
  else
    echo ""
  fi
}

INITDB_BIN="$(resolve_bin initdb)"
PG_CTL_BIN="$(resolve_bin pg_ctl)"
CREATEDB_BIN="$(resolve_bin createdb)"
PSQL_BIN="$(resolve_bin psql)"
PG_ISREADY_BIN="$(resolve_bin pg_isready)"
DB_NAME="stitched_thoughts_test"

require_binary() {
  local binary_path="$1"
  if [[ -z "$binary_path" || ! -x "$binary_path" ]]; then
    echo "Missing required binary: ${binary_path:-$2}" >&2
    exit 1
  fi
}

find_port() {
  local attempt port
  # Explicit override (e.g. this plan's 54001) wins; otherwise random free port.
  if [[ -n "${TEST_DB_PORT:-}" ]]; then
    port="$TEST_DB_PORT"
    if [[ -n "$PG_ISREADY_BIN" && -x "$PG_ISREADY_BIN" ]]; then
      if "$PG_ISREADY_BIN" -h 127.0.0.1 -p "$port" >/dev/null 2>&1; then
        echo "TEST_DB_PORT=$port is already in use." >&2
        exit 1
      fi
    fi
    echo "$port"
    return
  fi

  for attempt in $(seq 1 40); do
    port=$((20000 + RANDOM % 20000))
    if [[ -n "$PG_ISREADY_BIN" && -x "$PG_ISREADY_BIN" ]]; then
      if "$PG_ISREADY_BIN" -h 127.0.0.1 -p "$port" >/dev/null 2>&1; then
        continue
      fi
    fi

    echo "$port"
    return
  done

  echo "Could not find an available postgres port." >&2
  exit 1
}

start_cluster() {
  local output_mode="${1:-plain}"
  local cluster_dir data_dir socket_dir port database_url app_database_url stop_command
  local pg_ctl_for_cleanup="$PG_CTL_BIN"

  require_binary "$INITDB_BIN" initdb
  require_binary "$PG_CTL_BIN" pg_ctl
  require_binary "$CREATEDB_BIN" createdb
  require_binary "$PSQL_BIN" psql

  cluster_dir="$(mktemp -d -t stitched-thoughts-test-db.XXXXXX)"
  data_dir="${cluster_dir}/data"
  socket_dir="${cluster_dir}/socket"
  port="$(find_port)"

  cleanup_on_error() {
    if [[ -d "$data_dir" && -n "$pg_ctl_for_cleanup" ]]; then
      "$pg_ctl_for_cleanup" -D "$data_dir" -m fast -w stop >/dev/null 2>&1 || true
    fi
    rm -rf "$cluster_dir"
  }
  trap cleanup_on_error ERR

  mkdir -p "$socket_dir"
  "$INITDB_BIN" -D "$data_dir" --auth=trust --username=postgres >/dev/null
  "$PG_CTL_BIN" -D "$data_dir" -o "-F -p ${port} -h 127.0.0.1 -k ${socket_dir}" -w start >/dev/null
  "$CREATEDB_BIN" -h 127.0.0.1 -p "$port" -U postgres "$DB_NAME" >/dev/null
  # Two roles: `postgres` owns the schema and runs migrations; `app_runtime` is what the app and tests
  # connect as (no ownership, DML grants applied by drizzle-custom/).
  "$PSQL_BIN" -h 127.0.0.1 -p "$port" -U postgres -d "$DB_NAME" -v ON_ERROR_STOP=1 -q \
    -c "CREATE ROLE app_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE" >/dev/null

  # database_url = owner/migration role (DATABASE_MIGRATION_URL); app_database_url = app_runtime (DATABASE_URL).
  database_url="postgres://postgres@127.0.0.1:${port}/${DB_NAME}"
  app_database_url="postgres://app_runtime@127.0.0.1:${port}/${DB_NAME}"
  stop_command="${0} stop ${cluster_dir}"

  trap - ERR

  if [[ "$output_mode" == "json" ]]; then
    printf '{"databaseUrl":"%s","appDatabaseUrl":"%s","stopCommand":"%s","clusterDir":"%s"}\n' \
      "$database_url" "$app_database_url" "$stop_command" "$cluster_dir"
    return
  fi

  echo "DATABASE_MIGRATION_URL=$database_url"
  echo "DATABASE_URL=$app_database_url"
  echo "STOP_COMMAND=$stop_command"
}

stop_cluster() {
  local cluster_dir="${1:-}"
  if [[ -z "$cluster_dir" ]]; then
    echo "Usage: $0 stop <cluster_dir>" >&2
    exit 1
  fi

  local data_dir="${cluster_dir}/data"
  if [[ -d "$data_dir" && -n "$PG_CTL_BIN" && -x "$PG_CTL_BIN" ]]; then
    "$PG_CTL_BIN" -D "$data_dir" -m fast -w stop >/dev/null 2>&1 || true
  fi

  rm -rf "$cluster_dir"
}

command="${1:-start}"
case "$command" in
  start)
    if [[ "${2:-}" == "--json" ]]; then
      start_cluster "json"
    else
      start_cluster "plain"
    fi
    ;;
  stop)
    stop_cluster "${2:-}"
    ;;
  *)
    echo "Usage: $0 [start [--json] | stop <cluster_dir>]" >&2
    exit 1
    ;;
esac
