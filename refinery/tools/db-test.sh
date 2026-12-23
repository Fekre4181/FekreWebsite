#!/usr/bin/env bash
# Runs the migrations and the database tests against a throwaway database.
#   db-test.sh              plain Postgres 16+; needs only the server binaries
#   db-test.sh --supabase   Supabase's own Postgres image, as its non-superuser
#                           `postgres` role; needs Docker
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../supabase" && pwd)"
sql() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

if [ "${1:-}" = --supabase ]; then
  image="${SUPABASE_IMAGE:-supabase/postgres:17.6.1.063}"
  id="$(docker run -d --rm -e POSTGRES_PASSWORD=test -p 127.0.0.1::5432 "$image")"
  trap 'docker rm -f "$id" >/dev/null' EXIT
  export PGHOST=127.0.0.1 PGUSER=postgres PGPASSWORD=test PGDATABASE=postgres
  PGPORT="$(docker port "$id" 5432 | sed 's/.*://')"; export PGPORT
  for _ in $(seq 60); do docker logs "$id" 2>&1 | grep -q 'init process complete' && sql -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
  # The bare image predates the Auth service's own migrations. Apply the two
  # that matter here; a real project already has them.
  sql -U supabase_admin <<'SQL'
alter table auth.users rename column confirmed_at to email_confirmed_at;
create or replace function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
SQL
else
  bin="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  [ -n "$bin" ] || bin="$(dirname "$(command -v initdb)")"
  dir="$(mktemp -d)"
  run() { "$@"; }
  # Postgres refuses to run as root.
  if [ "$(id -u)" = 0 ]; then chown postgres "$dir"; run() { (cd / && runuser -u postgres -- "$@"); }; fi
  trap 'run "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
  run "$bin/initdb" -D "$dir/data" -A trust -U postgres --no-sync >/dev/null
  run "$bin/pg_ctl" -D "$dir/data" -o "-k $dir -c listen_addresses='' -c fsync=off" -l "$dir/log" -w start >/dev/null
  export PGHOST="$dir" PGUSER=postgres PGDATABASE=postgres
  sql -f "$root/compat/00_auth_shim.sql"
fi

for f in "$root"/migrations/*.sql; do sql -1 -f "$f"; done
for f in "$root"/tests/*.test.sql; do echo "# $(basename "$f")"; sql -o /dev/null -f "$f" 2>&1 | sed -E 's/^psql:[^ ]+ NOTICE:  //'; done
bash "$root/tests/races.sh"
