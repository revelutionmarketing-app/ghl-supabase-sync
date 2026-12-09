#!/usr/bin/env bash
# Runs the migration and the SQL behaviour tests against a THROWAWAY Postgres database.
#   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/ghl_sync_test npm run test:sql
# Do not point this at a database you care about: it creates the ghl_* tables in it.
set -euo pipefail
: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to a throwaway Postgres database}"
cd "$(dirname "$0")/.."

# Supabase provides these roles; create them on a plain Postgres so the permission tests run.
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
SQL

psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/migrations/0001_init.sql
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/sync.test.sql
