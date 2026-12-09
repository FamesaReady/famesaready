// Rebuilds a local test database that mimics the parts of Supabase the SQL relies on
// (roles + auth.uid()/auth.users), then applies every migration.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const DB = process.env.TEST_DB || 'famesa_test';
const psql = (db, sql) => execSync(`su postgres -c "psql -v ON_ERROR_STOP=1 -q -d ${db}"`, { input: sql, stdio: ['pipe', 'pipe', 'inherit'] });

psql('postgres', `drop database if exists ${DB} with (force); create database ${DB};`);
psql(DB, `
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname='famesa_api') then create role famesa_api login password 'local-test-only' noinherit; end if;
end $$;
grant anon, authenticated, service_role to famesa_api;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='famesa_admin') then create role famesa_admin login superuser password 'local-test-only'; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, email_confirmed_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt()->>'sub', '')::uuid $$;
`);
const dir = path.join(__dirname, '..', 'supabase', 'migrations');
for (const f of fs.readdirSync(dir).sort()) {
  psql(DB, fs.readFileSync(path.join(dir, f), 'utf8'));
  console.log('applied', f);
}
