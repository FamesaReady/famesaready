-- FAMESA Ready: let the database's own 5-minute schedule call the send-emails function without
-- anyone having to invent, copy or paste a secret.
--
-- Before: the schedule and the function had to be given the same hand-typed CRON_SECRET.
-- Now: the database makes its own random secret once and keeps it in a locked table. The schedule
-- sends it in the x-cron-secret header; the function asks the database (with the server key)
-- whether the header is right. The secret never appears in the repository, the website, the
-- dashboard or a chat. A CRON_SECRET set on the function keeps working as before.

create table if not exists server_secrets (
  name       text primary key,
  value      text not null,
  created_at timestamptz not null default now()
);
alter table server_secrets enable row level security;        -- no policies: nobody reads it through the API
revoke all on server_secrets from public, anon, authenticated;

-- Made once. Running this file again keeps the existing secret, so the schedule keeps working.
insert into server_secrets(name, value)
values ('cron', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- True when the header sent by the schedule matches. Hashes are compared, not the values.
create or replace function cron_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(length(p_secret) >= 32 and exists (
    select 1 from server_secrets s
    where s.name = 'cron' and sha256(convert_to(s.value, 'UTF8')) = sha256(convert_to(p_secret, 'UTF8'))), false)
$$;

revoke execute on function cron_secret_ok(text) from public, anon, authenticated;
grant execute on function cron_secret_ok(text) to service_role;
