-- FAMESA Ready: waitlist double opt-in.
-- A sign-up is stored as 'unverified' and is not on the waitlist until the person clicks the link
-- in the verification email. Only verified people are counted, given a position or sent a notice.
--
-- The email is sent by the `waitlist` edge function, which is the only caller of waitlist_signup().
-- The link token is never stored: the table keeps its SHA-256 hash.
--
-- Safe to run on the live database while the previous site is still up: the old join_waitlist()
-- keeps working until 0009 removes it (its sign-ups are stored as 'unverified').

alter table waitlist
  add column if not exists verified_at       timestamptz,
  add column if not exists verify_token_hash text,
  add column if not exists verify_sent_at    timestamptz,
  add column if not exists verify_expires_at timestamptz;

alter table waitlist drop constraint if exists waitlist_status_check;
alter table waitlist add constraint waitlist_status_check
  check (status in ('unverified', 'waiting', 'notified', 'converted', 'removed'));
alter table waitlist alter column status set default 'unverified';

create unique index if not exists waitlist_verify_token
  on waitlist(verify_token_hash) where verify_token_hash is not null;

-- People who joined before this change never proved their address. They stay in the table, shown
-- as "not confirmed" in Admin, and join the list when they sign up again and click the link.
update waitlist set status = 'unverified' where status = 'waiting' and verified_at is null;

-- ---------------------------------------------------------------- rate limiting by an explicit key
-- rate_limit() reads the caller's address from the API request. The edge function calls the
-- database itself, so it passes the visitor's address in and uses this instead.
create or replace function rate_limit_key(p_key text, p_max int, p_window interval) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  n int;
  b timestamptz := date_bin(p_window, now(), '2000-01-01'::timestamptz);
begin
  insert into rate_limits(key, bucket, count) values (p_key, b, 1)
  on conflict (key, bucket) do update set count = rate_limits.count + 1
  returning count into n;
  delete from rate_limits where bucket < now() - interval '2 days';
  return n <= p_max;
end $$;

-- ---------------------------------------------------------------- sign-up (edge function only)
-- Stores or refreshes the sign-up and, when an email should go out, returns a fresh link token.
-- Limits, because this endpoint makes the site send email to an address a stranger typed:
--   6 sign-ups an hour from one address on the network,
--   one email a minute and 3 a day to one email address,
--   80 verification emails a day in total.
create or replace function waitlist_signup(p jsonb, p_ip text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p->>'email', '')));
  v_name  text := btrim(coalesce(p->>'name', ''));
  v_phone text := nullif(btrim(coalesce(p->>'phone', '')), '');
  v_plan  text := nullif(btrim(coalesce(p->>'plan_interest', '')), '');
  v_reason text := nullif(btrim(coalesce(p->>'reason', '')), '');
  v_ip    text := coalesce(nullif(btrim(coalesce(p_ip, '')), ''), 'unknown');
  w waitlist;
  v_token text;
begin
  if not rate_limit_key('waitlist:' || v_ip, 6, interval '1 hour') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if length(v_name) < 2 or length(v_name) > 100 or length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(coalesce(v_phone, '')) > 30 or length(coalesce(v_plan, '')) > 60
     or length(coalesce(v_reason, '')) > 60 then
    return jsonb_build_object('ok', false, 'error', 'invalid_details');
  end if;

  -- A verified entry is never changed by a stranger typing its email address again.
  insert into waitlist(name, email, phone, plan_interest, reason, status)
  values (v_name, v_email, v_phone, v_plan, v_reason, 'unverified')
  on conflict (email) do update set
    name = case when waitlist.verified_at is null then excluded.name else waitlist.name end,
    phone = case when waitlist.verified_at is null then coalesce(excluded.phone, waitlist.phone) else waitlist.phone end,
    plan_interest = case when waitlist.verified_at is null
                         then coalesce(excluded.plan_interest, waitlist.plan_interest) else waitlist.plan_interest end,
    reason = case when waitlist.verified_at is null then coalesce(excluded.reason, waitlist.reason) else waitlist.reason end,
    status = case when waitlist.status = 'removed'
                  then (case when waitlist.verified_at is null then 'unverified' else 'waiting' end)
                  else waitlist.status end
  returning * into w;

  if w.verified_at is not null then
    return jsonb_build_object('ok', true, 'send', false, 'state', 'already_verified');
  end if;
  if w.verify_sent_at is not null and w.verify_sent_at > app_now() - interval '60 seconds' then
    return jsonb_build_object('ok', true, 'send', false, 'state', 'recently_sent');
  end if;
  if not rate_limit_key('waitlist_email:' || v_email, 3, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'too_many_emails');
  end if;
  if not rate_limit_key('waitlist_emails_all', 80, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'try_later');
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  update waitlist
     set verify_token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
         verify_sent_at = app_now(),
         verify_expires_at = app_now() + interval '7 days'
   where id = w.id;
  return jsonb_build_object('ok', true, 'send', true, 'state', 'sent', 'email', v_email,
                            'token', v_token, 'link_days', 7);
end $$;

-- The email could not be sent: let the person try again straight away.
create or replace function waitlist_send_failed(p_email text) returns void
language sql security definer set search_path = public as $$
  update waitlist set verify_sent_at = null
   where email = lower(btrim(p_email)) and verified_at is null
$$;

-- ---------------------------------------------------------------- verification (the emailed link)
create or replace function waitlist_verify(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w waitlist;
  pos int;
  v_first boolean := false;
begin
  if not rate_limit('waitlist_verify', 30, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_link');
  end if;
  select * into w from waitlist
   where verify_token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if w.id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_link');
  end if;
  if w.verified_at is null then
    if w.verify_expires_at is null or w.verify_expires_at < app_now() then
      return jsonb_build_object('ok', false, 'error', 'link_expired');
    end if;
    update waitlist
       set verified_at = app_now(),
           status = case when status = 'unverified' then 'waiting' else status end
     where id = w.id returning * into w;
    v_first := true;
  end if;
  if w.status = 'waiting' then
    select count(*) into pos from waitlist x
     where x.status = 'waiting'
       and (coalesce(x.verified_at, x.created_at), x.id) <= (coalesce(w.verified_at, w.created_at), w.id);
  end if;
  return jsonb_build_object('ok', true, 'already', not v_first, 'position', pos);
end $$;

-- ---------------------------------------------------------------- admin
-- Position is the order in which people confirmed, so a late confirmation never moves anyone back.
create or replace function admin_waitlist() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'position',
        case when w.status = 'waiting' then
          (select count(*) from waitlist x where x.status = 'waiting'
             and (coalesce(x.verified_at, x.created_at), x.id) <= (coalesce(w.verified_at, w.created_at), w.id)) end,
      'name', w.name, 'email', w.email, 'phone', w.phone, 'plan_interest', w.plan_interest,
      'reason', w.reason, 'status', w.status, 'created_at', w.created_at, 'notified_at', w.notified_at,
      'verified_at', w.verified_at, 'verify_sent_at', w.verify_sent_at)
      order by (w.status = 'waiting') desc, (w.status = 'unverified'), coalesce(w.verified_at, w.created_at), w.id)
    from waitlist w), '[]');
end $$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function rate_limit_key(text, int, interval), waitlist_signup(jsonb, text),
  waitlist_send_failed(text), waitlist_verify(text) from public, anon, authenticated;
grant execute on function waitlist_verify(text) to anon, authenticated;
grant execute on function rate_limit_key(text, int, interval), waitlist_signup(jsonb, text),
  waitlist_send_failed(text), waitlist_verify(text), admin_waitlist() to service_role;
