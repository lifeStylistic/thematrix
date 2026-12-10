#!/usr/bin/env bash
# Apply migrations to a throwaway local PostgreSQL and run the permission tests.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/../.."
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}"
WORK="$(mktemp -d)"; if [ "$(id -u)" = 0 ]; then RUNAS="${PG_RUNAS:-postgres}"; chown "$RUNAS" "$WORK"; AS="runuser -u $RUNAS --"; else AS=""; fi
trap '$AS "$PGBIN/pg_ctl" -D "$WORK/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
$AS "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
$AS "$PGBIN/pg_ctl" -D "$WORK/data" -o "-k $WORK -p 54329 -c listen_addresses=''" -l "$WORK/log" start >/dev/null
export PGHOST="$WORK" PGPORT=54329 PGUSER=postgres
createdb dfp_test
psql -q -v ON_ERROR_STOP=1 -d dfp_test -f "$HERE/supabase_stub.sql"
for m in "$ROOT"/supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d dfp_test -f "$m"; done
psql -q -v ON_ERROR_STOP=1 -d dfp_test -f "$HERE/rls_test.sql"
