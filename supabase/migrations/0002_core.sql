-- FAMESA Ready: core rules (time, capacity, checkout, payment confirmation)

-- ---------------------------------------------------------------- helpers
-- app_now() is now() in production. Tests set app.now on their own connection.
-- The clock. Tests may override it with the app.now setting, but never on the live database:
-- a hosted Supabase database is always named "postgres", and there the real time is always used.
create or replace function app_now() returns timestamptz
language sql stable set search_path = public as $$
  select case when current_database() = 'postgres' then now()
              else coalesce(nullif(current_setting('app.now', true), '')::timestamptz, now()) end
$$;

create or replace function cfg(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select value from settings where key = p_key
$$;

create or replace function tz() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(cfg('schedule')->>'timezone', 'America/Winnipeg')
$$;

create or replace function local_today() returns date
language sql stable security definer set search_path = public as $$
  select (app_now() at time zone tz())::date
$$;

create or replace function window_open_at(p_delivery date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((p_delivery - (s->>'open_days_before')::int)::timestamp + (s->>'open_time')::time)
           at time zone (s->>'timezone')
  from (select cfg('schedule') s) x
$$;

create or replace function window_close_at(p_delivery date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((p_delivery - (s->>'close_days_before')::int)::timestamp + (s->>'close_time')::time)
           at time zone (s->>'timezone')
  from (select cfg('schedule') s) x
$$;

-- The next Tuesday a new order can still make: its Friday close has not passed.
-- The delivery day the kitchen is working toward: the first delivery day on or after today.
create or replace function current_delivery_date() returns date
language plpgsql stable security definer set search_path = public as $$
declare
  s jsonb := cfg('schedule');
  d date := local_today();
  dow int := (s->>'delivery_isodow')::int;
begin
  d := d + ((dow - extract(isodow from d)::int + 7) % 7);
  return greatest(d, (s->>'first_delivery_date')::date);
end $$;

create or replace function next_delivery_date() returns date
language plpgsql stable security definer set search_path = public as $$
declare
  s jsonb := cfg('schedule');
  d date := local_today();
  dow int := (s->>'delivery_isodow')::int;
begin
  d := d + ((dow - extract(isodow from d)::int + 7) % 7);
  if d < (s->>'first_delivery_date')::date then
    d := (s->>'first_delivery_date')::date;
  end if;
  while app_now() >= window_close_at(d) loop
    d := d + 7;
  end loop;
  return d;
end $$;

create or replace function current_email() returns text
language sql stable security definer set search_path = public as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where email = current_email())
$$;

create or replace function require_staff() returns text
language plpgsql stable security definer set search_path = public as $$
declare e text := current_email();
begin
  if e is null or not exists (select 1 from staff where email = e) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return e;
end $$;

create or replace function audit(p_actor text, p_action text, p_entity text, p_id text, p_detail jsonb)
returns void language sql security definer set search_path = public as $$
  insert into audit_log(actor, action, entity, entity_id, detail)
  values (p_actor, p_action, p_entity, p_id, p_detail)
$$;

create or replace function enqueue_email(p_to text, p_template text, p_payload jsonb, p_dedupe text,
                                         p_after timestamptz default null)
returns void language sql security definer set search_path = public as $$
  insert into email_outbox(to_email, template, payload, dedupe_key, send_after)
  values (lower(p_to), p_template, coalesce(p_payload, '{}'), p_dedupe, coalesce(p_after, app_now()))
  on conflict (dedupe_key) do nothing
$$;

create or replace function rate_limit(p_action text, p_max int, p_window interval) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  ip text;
  n int;
  b timestamptz := date_bin(p_window, now(), '2000-01-01'::timestamptz);
begin
  begin
    ip := split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1);
  exception when others then ip := '';
  end;
  if coalesce(ip, '') = '' then ip := 'unknown'; end if;
  insert into rate_limits(key, bucket, count) values (p_action || ':' || ip, b, 1)
  on conflict (key, bucket) do update set count = rate_limits.count + 1
  returning count into n;
  delete from rate_limits where bucket < now() - interval '1 day';
  return n <= p_max;
end $$;

-- ---------------------------------------------------------------- money
create or replace function delivery_fee_for(p_subtotal_cents int) returns int
language sql stable security definer set search_path = public as $$
  select case when p_subtotal_cents > (d->>'free_over_cents')::int then 0
              else (d->>'fee_cents')::int end
  from (select cfg('delivery') d) x
$$;

create or replace function plan_json(p plans) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'slug', p.slug, 'name', p.name, 'meals_per_week', p.meals_per_week,
    'price_per_meal_cents', p.price_per_meal_cents,
    'week_cents', p.meals_per_week * p.price_per_meal_cents,
    'delivery_fee_cents', delivery_fee_for(p.meals_per_week * p.price_per_meal_cents),
    'week_total_cents', p.meals_per_week * p.price_per_meal_cents
                        + delivery_fee_for(p.meals_per_week * p.price_per_meal_cents),
    'founding', p.slug = (cfg('founding')->>'plan_slug'))
$$;

-- ---------------------------------------------------------------- capacity
create or replace function expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update checkouts set status = 'expired'
  where status = 'open' and hold_expires_at <= app_now();
  get diagnostics n = row_count;
  return n;
end $$;

-- A spot counts only when payment is confirmed. Holds are reported separately.
create or replace function founding_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := cfg('founding');
  cap int := (f->>'cap')::int;
  paid int;
  held int;
  active int;
  held_all int;
  max_active int := (cfg('capacity')->>'max_active_customers')::int;
  deadline_at timestamptz := (((f->>'deadline')::date + 1)::timestamp at time zone tz());
  left_ int;
  reason text := null;
begin
  select count(*) into paid from subscriptions where is_founding;
  select count(*) into held from checkouts
    where is_founding and status = 'open' and hold_expires_at > app_now();
  select count(*) into active from subscriptions where status = 'active';
  select count(*) into held_all from checkouts
    where status = 'open' and hold_expires_at > app_now();
  left_ := greatest(0, least(cap - paid, max_active - active));
  if not coalesce((f->>'enabled')::boolean, false) then reason := 'disabled';
  elsif app_now() >= deadline_at then reason := 'deadline';
  elsif left_ <= 0 then reason := 'full';
  end if;
  return jsonb_build_object(
    'open', reason is null, 'reason', reason, 'cap', cap, 'paid', paid,
    'spots_left', case when reason in ('disabled','deadline') then 0 else left_ end,
    'held', held, 'deadline', f->>'deadline',
    'capacity_left', greatest(0, max_active - active), 'held_all', held_all);
end $$;

-- ---------------------------------------------------------------- menu
create or replace function slot_order(p_slot text) returns int
language sql immutable set search_path = public as $$
  select array_position(array['champion','new_1','new_2','new_3',
    'seasonal_vegan','seasonal_pasta','seasonal_land','seasonal_sea'], p_slot)
$$;

create or replace function slot_label(p_slot text, p_champion_label text) returns text
language sql immutable set search_path = public as $$
  select case p_slot
    when 'champion' then p_champion_label
    when 'new_1' then 'New Dish' when 'new_2' then 'New Dish' when 'new_3' then 'New Dish'
    when 'seasonal_vegan' then 'Seasonal · Vegan'
    when 'seasonal_pasta' then 'Seasonal · Pasta'
    when 'seasonal_land' then 'Seasonal · Land'
    when 'seasonal_sea' then 'Seasonal · Sea' end
$$;

-- Portions of a dish already picked for one Tuesday (paid orders only).
create or replace function dish_allocated(p_dish uuid, p_delivery date, p_except_order uuid default null)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(oi.quantity), 0)::int
  from order_items oi join orders o on o.id = oi.order_id
  where oi.dish_id = p_dish and o.delivery_date = p_delivery and o.status <> 'cancelled'
    and (p_except_order is null or o.id <> p_except_order)
$$;

create or replace function dish_json(d dishes, p_label text, p_delivery date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  ef jsonb;
  names jsonb := coalesce(cfg('allergens'), '[]');
  contains text;
  remaining int := null;
begin
  select e into ef from jsonb_array_elements(cfg('eat_first')) e where e->>'key' = d.eat_first;
  select string_agg(coalesce((select a->>'label' from jsonb_array_elements(names) a where a->>'key' = k), k), ', ')
    into contains from unnest(d.allergens) k;
  if d.portion_cap is not null and p_delivery is not null then
    remaining := greatest(0, d.portion_cap - dish_allocated(d.id, p_delivery));
  end if;
  return jsonb_build_object(
    'id', d.id, 'slot', d.slot, 'slot_label', slot_label(d.slot, p_label),
    'name', d.name, 'description', d.description, 'ingredients', d.ingredients,
    'allergens', to_jsonb(d.allergens), 'allergens_declared', d.allergens_declared,
    'contains', case when not d.allergens_declared then null
                     when contains is null then 'No priority allergens declared' else contains end,
    'calories', d.calories, 'protein_g', d.protein_g, 'carbs_g', d.carbs_g, 'fat_g', d.fat_g,
    'eat_first', ef, 'reheat_steps', d.reheat_steps, 'best_before_days', d.best_before_days,
    'photo_url', d.photo_url, 'remaining', remaining,
    'sold_out', d.closed or (remaining is not null and remaining <= 0));
end $$;

create or replace function menu_json(p_month date, p_delivery date default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'month', m.month, 'champion_label', m.champion_label,
    'dishes', coalesce((select jsonb_agg(dish_json(d, m.champion_label, p_delivery) order by slot_order(d.slot))
                        from dishes d where d.menu_month = m.month), '[]'))
  from menus m where m.month = p_month and m.status = 'published'
$$;

-- ---------------------------------------------------------------- picks
-- Validates a set of picks and returns null when valid, or an error object.
create or replace function validate_picks(p_items jsonb, p_month date, p_delivery date,
                                          p_meals int, p_except_order uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  it jsonb; d dishes; q int; total int := 0;
  max_per int := nullif(cfg('policies')->>'max_per_dish', '')::int;
  seen uuid[] := '{}';
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_picks');
  end if;
  -- Lock the month's dishes in a fixed order so two customers cannot both take the last portion.
  perform 1 from dishes where menu_month = p_month order by id for update;
  for it in select * from jsonb_array_elements(p_items) loop
    begin
      q := (it->>'quantity')::int;
      select * into d from dishes where id = (it->>'dish_id')::uuid and menu_month = p_month;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'invalid_picks');
    end;
    if d.id is null or q is null or q < 1 or d.id = any(seen) then
      return jsonb_build_object('ok', false, 'error', 'invalid_picks');
    end if;
    seen := seen || d.id;
    if d.closed then
      return jsonb_build_object('ok', false, 'error', 'dish_sold_out', 'dish', d.name);
    end if;
    if max_per is not null and q > max_per then
      return jsonb_build_object('ok', false, 'error', 'too_many_of_one', 'dish', d.name, 'max', max_per);
    end if;
    if d.portion_cap is not null
       and dish_allocated(d.id, p_delivery, p_except_order) + q > d.portion_cap then
      return jsonb_build_object('ok', false, 'error', 'dish_sold_out', 'dish', d.name,
        'remaining', greatest(0, d.portion_cap - dish_allocated(d.id, p_delivery, p_except_order)));
    end if;
    total := total + q;
  end loop;
  if total <> p_meals then
    return jsonb_build_object('ok', false, 'error', 'wrong_count', 'picked', total, 'needed', p_meals);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- checkout
create or replace function checkout_summary(c checkouts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'token', c.token, 'status', c.status,
    'plan', plan_json(p), 'is_founding', c.is_founding, 'weeks', c.weeks,
    'first_delivery_date', c.first_delivery_date,
    'subtotal_cents', c.subtotal_cents, 'delivery_fee_cents', c.delivery_fee_cents,
    'total_cents', c.total_cents, 'currency', 'CAD',
    'hold_expires_at', c.hold_expires_at,
    'name', c.contact->>'name', 'email', c.email,
    'address', jsonb_build_object('line1', c.contact->>'address_line1', 'unit', c.contact->>'unit',
               'city', c.contact->>'city', 'province', 'MB', 'postal_code', c.contact->>'postal_code'),
    'picks', (select coalesce(jsonb_agg(jsonb_build_object('dish_id', d.id, 'name', d.name,
                       'quantity', (i->>'quantity')::int) order by slot_order(d.slot)), '[]')
              from jsonb_array_elements(c.picks) i join dishes d on d.id = (i->>'dish_id')::uuid),
    'picks_later', jsonb_array_length(c.picks) = 0,
    'founding_number', (select founding_number from subscriptions s where s.id = c.subscription_id),
    'gateway', c.gateway)
  from plans p where p.slug = c.plan_slug
$$;

create or replace function normalize_postal(p text) returns text
language sql immutable set search_path = public as $$
  select case when upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) ~ '^[A-Z][0-9][A-Z][0-9][A-Z][0-9]$'
    then substr(upper(regexp_replace(p, '[^A-Za-z0-9]', '', 'g')), 1, 3) || ' '
      || substr(upper(regexp_replace(p, '[^A-Za-z0-9]', '', 'g')), 4, 3) end
$$;

create or replace function in_delivery_area(p_city text, p_postal text) returns boolean
language sql stable security definer set search_path = public as $$
  select lower(btrim(coalesce(p_city, ''))) = lower(d->>'city')
     and normalize_postal(p_postal) is not null
     and exists (select 1 from jsonb_array_elements_text(d->'postal_prefixes') pre
                 where normalize_postal(p_postal) like upper(pre) || '%')
  from (select cfg('delivery') d) x
$$;

-- Step 2 -> 3 of checkout. Computes every total on the server and holds a spot briefly.
create or replace function create_checkout(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p->>'email', '')));
  v_name text := btrim(coalesce(p->>'name', ''));
  v_phone text := regexp_replace(coalesce(p->>'phone', ''), '[^0-9+]', '', 'g');
  v_line1 text := btrim(coalesce(p->>'address_line1', ''));
  v_city text := btrim(coalesce(p->>'city', ''));
  v_postal text := normalize_postal(p->>'postal_code');
  v_founding boolean := coalesce((p->>'founding')::boolean, false);
  v_plan plans;
  f jsonb := cfg('founding');
  pay jsonb := cfg('payment');
  fs jsonb;
  v_first date;
  v_month date;
  v_picks jsonb := coalesce(p->'picks', '[]');
  v_err jsonb;
  v_weeks int; v_sub int; v_fee int;
  v_hold interval;
  c checkouts;
  flags text[];
begin
  if not rate_limit('checkout', 20, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if pay->>'gateway' = 'not_configured' then
    return jsonb_build_object('ok', false, 'error', 'checkout_closed');
  end if;
  if length(v_name) < 2 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 10 or length(v_line1) < 3 then
    return jsonb_build_object('ok', false, 'error', 'invalid_details');
  end if;
  if v_postal is null or not in_delivery_area(v_city, v_postal) then
    return jsonb_build_object('ok', false, 'error', 'out_of_area');
  end if;
  select * into v_plan from plans where slug = p->>'plan' and active;
  if v_plan.slug is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_plan');
  end if;
  if exists (select 1 from customers cu join subscriptions s on s.customer_id = cu.id
             where cu.email = v_email and s.status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'already_customer');
  end if;

  -- One at a time through the capacity check.
  perform pg_advisory_xact_lock(hashtext('famesa_capacity'));
  perform expire_holds();
  -- A retry by the same person replaces their earlier hold instead of taking two.
  update checkouts set status = 'cancelled' where status = 'open' and email = v_email;
  fs := founding_status();

  if v_founding then
    if v_plan.slug <> f->>'plan_slug' then
      return jsonb_build_object('ok', false, 'error', 'founding_plan_only');
    end if;
    if fs->>'reason' in ('disabled', 'deadline') then
      return jsonb_build_object('ok', false, 'error', 'founding_closed');
    end if;
    if (fs->>'spots_left')::int <= 0 then
      return jsonb_build_object('ok', false, 'error', 'founding_full');
    end if;
    if (fs->>'spots_left')::int - (fs->>'held')::int <= 0 then
      return jsonb_build_object('ok', false, 'error', 'spots_held');
    end if;
    if exists (select 1 from subscriptions s join customers cu on cu.id = s.customer_id
               where s.is_founding and cu.postal_code = v_postal
                 and lower(cu.address_line1) = lower(v_line1)
                 and coalesce(lower(cu.unit), '') = coalesce(lower(btrim(p->>'unit')), '')) then
      return jsonb_build_object('ok', false, 'error', 'household_exists');
    end if;
  end if;
  if (fs->>'capacity_left')::int <= 0 then
    return jsonb_build_object('ok', false, 'error', 'capacity_full');
  end if;
  if (fs->>'capacity_left')::int - (fs->>'held_all')::int <= 0 then
    return jsonb_build_object('ok', false, 'error', 'spots_held');
  end if;

  v_first := next_delivery_date();
  v_month := date_trunc('month', v_first)::date;
  if exists (select 1 from menus where month = v_month and status = 'published') then
    v_err := validate_picks(v_picks, v_month, v_first, v_plan.meals_per_week);
    if v_err is not null then return v_err; end if;
  else
    v_picks := '[]';   -- menu not published yet: picks happen in the order window
  end if;

  if v_founding then
    v_weeks := (f->>'commitment_weeks')::int;
    v_sub := v_weeks * v_plan.meals_per_week * v_plan.price_per_meal_cents;
    v_fee := 0;        -- free delivery for the first month
  else
    v_weeks := 1;
    v_sub := v_plan.meals_per_week * v_plan.price_per_meal_cents;
    v_fee := delivery_fee_for(v_sub);
  end if;
  v_hold := case when pay->>'gateway' = 'manual'
                 then make_interval(hours => coalesce((pay->>'manual_hold_hours')::int, 24))
                 -- Stripe's hosted page cannot expire in under 30 minutes, so the hold must outlast it.
                 when pay->>'gateway' = 'stripe'
                 then make_interval(mins => greatest(coalesce((pay->>'hold_minutes')::int, 20), 40))
                 else make_interval(mins => coalesce((pay->>'hold_minutes')::int, 20)) end;

  select coalesce(array_agg(x), '{}') into flags
    from jsonb_array_elements_text(coalesce(p->'allergen_flags', '[]')) x;

  insert into checkouts(plan_slug, is_founding, email, contact, picks, first_delivery_date, weeks,
                        subtotal_cents, delivery_fee_cents, total_cents, hold_expires_at, gateway)
  values (v_plan.slug, v_founding, v_email,
          jsonb_build_object('name', v_name, 'phone', v_phone, 'address_line1', v_line1,
            'unit', nullif(btrim(coalesce(p->>'unit', '')), ''), 'city', 'Winnipeg',
            'postal_code', v_postal,
            'delivery_notes', nullif(btrim(coalesce(p->>'delivery_notes', '')), ''),
            'allergen_flags', to_jsonb(flags),
            'allergen_notes', nullif(btrim(coalesce(p->>'allergen_notes', '')), '')),
          v_picks, v_first, v_weeks, v_sub, v_fee, v_sub + v_fee, app_now() + v_hold, pay->>'gateway')
  returning * into c;

  return jsonb_build_object('ok', true, 'checkout', checkout_summary(c));
end $$;

create or replace function get_checkout(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c checkouts;
begin
  perform expire_holds();
  select * into c from checkouts where token = p_token;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'checkout', checkout_summary(c),
    'manual_instructions', case when c.gateway = 'manual' then cfg('payment')->>'manual_instructions' end);
end $$;

-- ---------------------------------------------------------------- paid weeks
create or replace function customer_address(cu customers) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('name', cu.name, 'phone', cu.phone, 'line1', cu.address_line1,
    'unit', cu.unit, 'city', cu.city, 'province', cu.province, 'postal_code', cu.postal_code,
    'delivery_notes', cu.delivery_notes)
$$;

-- Adds paid Tuesdays to a subscription. Price lock and delivery fee state are applied here.
create or replace function add_paid_weeks(p_sub uuid, p_weeks int, p_payment uuid)
returns date[] language plpgsql security definer set search_path = public as $$
declare
  s subscriptions; pl plans; cu customers;
  d date; per_meal int; sub_c int; fee int; made date[] := '{}';
begin
  select * into s from subscriptions where id = p_sub for update;
  select * into pl from plans where slug = s.plan_slug;
  select * into cu from customers where id = s.customer_id;
  select coalesce(max(delivery_date) + 7, s.start_date) into d from orders where subscription_id = s.id;
  if d < next_delivery_date() and exists (select 1 from orders where subscription_id = s.id) then
    d := next_delivery_date();   -- a lapsed customer restarts on the next available Tuesday
  end if;
  for i in 1..p_weeks loop
    per_meal := case when s.price_lock and s.price_lock_until is not null and d <= s.price_lock_until
                     then s.locked_price_per_meal_cents else pl.price_per_meal_cents end;
    sub_c := pl.meals_per_week * per_meal;
    fee := case when s.free_delivery_until is not null and d <= s.free_delivery_until then 0
                else delivery_fee_for(sub_c) end;
    insert into orders(subscription_id, customer_id, delivery_date, meals_total, subtotal_cents,
                       delivery_fee_cents, total_cents, payment_id, address)
    values (s.id, s.customer_id, d, pl.meals_per_week, sub_c, fee, sub_c + fee, p_payment,
            customer_address(cu));
    made := made || d;
    d := d + 7;
  end loop;
  return made;
end $$;

-- What the next regular week costs a subscription (used by admin and by gateways).
create or replace function next_week_charge(p_sub uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s subscriptions; pl plans; d date; per_meal int; sub_c int; fee int;
begin
  select * into s from subscriptions where id = p_sub;
  select * into pl from plans where slug = s.plan_slug;
  select greatest(coalesce(max(delivery_date) + 7, s.start_date), next_delivery_date()) into d
    from orders where subscription_id = s.id;
  per_meal := case when s.price_lock and s.price_lock_until is not null and d <= s.price_lock_until
                   then s.locked_price_per_meal_cents else pl.price_per_meal_cents end;
  sub_c := pl.meals_per_week * per_meal;
  fee := case when s.free_delivery_until is not null and d <= s.free_delivery_until then 0
              else delivery_fee_for(sub_c) end;
  return jsonb_build_object('delivery_date', d, 'subtotal_cents', sub_c,
                            'delivery_fee_cents', fee, 'total_cents', sub_c + fee);
end $$;

-- ---------------------------------------------------------------- payment confirmation
-- Called only by the payment gateway (webhook) or by staff marking a manual payment.
-- Safe to call twice: the second call returns the first result.
create or replace function confirm_payment(p_token uuid, p_gateway text, p_ref text,
                                           p_amount_cents int, p_actor text default null,
                                           p_gateway_customer text default null,
                                           p_gateway_subscription text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c checkouts; pl plans; cu customers; s subscriptions;
  f jsonb := cfg('founding');
  fs jsonb;
  v_pay uuid; v_num int; v_dates date[]; it jsonb; v_first_order uuid;
begin
  perform pg_advisory_xact_lock(hashtext('famesa_capacity'));
  select * into c from checkouts where token = p_token for update;
  if c.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if c.status = 'paid' then
    -- The same confirmation arriving twice is harmless. A second, different payment on a
    -- checkout that is already paid is money taken twice: record it so it gets refunded.
    if p_ref is not null and not exists (select 1 from payments where checkout_id = c.id and gateway = p_gateway and gateway_ref = p_ref) then
      insert into payments(customer_id, subscription_id, checkout_id, amount_cents, status, gateway, gateway_ref, description, paid_at, recorded_by)
      select pm.customer_id, pm.subscription_id, c.id, p_amount_cents, 'needs_refund', p_gateway, p_ref,
             'Second payment on a checkout that was already paid. Refund.', app_now(), p_actor
      from payments pm where pm.checkout_id = c.id and pm.status = 'paid' limit 1
      on conflict (gateway, gateway_ref) do nothing;
      perform audit(p_actor, 'duplicate_payment', 'checkout', c.id::text, jsonb_build_object('ref', p_ref, 'amount_cents', p_amount_cents));
      return jsonb_build_object('ok', true, 'already', true, 'duplicate_payment', true, 'checkout', checkout_summary(c));
    end if;
    return jsonb_build_object('ok', true, 'already', true, 'checkout', checkout_summary(c));
  end if;
  if c.status = 'overflow' then
    return jsonb_build_object('ok', false, 'error', 'overflow');
  end if;
  if p_amount_cents is distinct from c.total_cents then
    perform audit(p_actor, 'payment_amount_mismatch', 'checkout', c.id::text,
                  jsonb_build_object('expected', c.total_cents, 'received', p_amount_cents));
    return jsonb_build_object('ok', false, 'error', 'amount_mismatch');
  end if;

  perform expire_holds();
  select * into c from checkouts where id = c.id;
  fs := founding_status();
  -- The same person paying twice (an old tab, a second attempt) never gets two subscriptions.
  if exists (select 1 from customers x join subscriptions y on y.customer_id = x.id
             where x.email = c.email and y.status = 'active') then
    update checkouts set status = 'overflow', gateway_ref = p_ref where id = c.id;
    insert into payments(checkout_id, amount_cents, status, gateway, gateway_ref, description, paid_at, recorded_by)
    values (c.id, p_amount_cents, 'needs_refund', p_gateway, p_ref,
            'Duplicate payment: this customer already has an active subscription. Refund.', app_now(), p_actor);
    perform audit(p_actor, 'payment_duplicate', 'checkout', c.id::text, null);
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;
  -- A late payment on a lapsed hold only gets a spot if one is still free.
  if c.status <> 'open' and (
       (c.is_founding and (not (fs->>'open')::boolean or (fs->>'spots_left')::int - (fs->>'held')::int <= 0))
       or (fs->>'capacity_left')::int - (fs->>'held_all')::int <= 0) then
    update checkouts set status = 'overflow', gateway_ref = p_ref where id = c.id;
    insert into payments(checkout_id, amount_cents, status, gateway, gateway_ref, description, paid_at, recorded_by)
    values (c.id, p_amount_cents, 'needs_refund', p_gateway, p_ref,
            'Paid after the hold lapsed and no spot was left. Refund and offer the waitlist.', app_now(), p_actor);
    perform audit(p_actor, 'payment_overflow', 'checkout', c.id::text, null);
    return jsonb_build_object('ok', false, 'error', 'overflow');
  end if;
  -- A founding payment that lands after the cap or deadline on a live hold is still honoured:
  -- the hold was granted while the offer was open.

  select * into pl from plans where slug = c.plan_slug;

  insert into customers(email, name, phone, address_line1, unit, city, postal_code,
                        delivery_notes, allergen_flags, allergen_notes, status, start_date)
  values (c.email, c.contact->>'name', c.contact->>'phone', c.contact->>'address_line1',
          c.contact->>'unit', c.contact->>'city', c.contact->>'postal_code',
          c.contact->>'delivery_notes',
          coalesce((select array_agg(x) from jsonb_array_elements_text(c.contact->'allergen_flags') x), '{}'),
          c.contact->>'allergen_notes', 'active', c.first_delivery_date)
  on conflict (email) do update set
    name = excluded.name, phone = excluded.phone, address_line1 = excluded.address_line1,
    unit = excluded.unit, city = excluded.city, postal_code = excluded.postal_code,
    delivery_notes = excluded.delivery_notes, allergen_flags = excluded.allergen_flags,
    allergen_notes = excluded.allergen_notes, status = 'active',
    start_date = coalesce(customers.start_date, excluded.start_date)
  returning * into cu;

  if c.is_founding then
    select coalesce(max(founding_number), 0) + 1 into v_num from subscriptions where is_founding;
  end if;

  insert into subscriptions(customer_id, plan_slug, is_founding, founding_number, price_lock,
        price_lock_until, locked_price_per_meal_cents, free_delivery_until, start_date,
        gateway, gateway_customer_ref, gateway_subscription_ref)
  values (cu.id, c.plan_slug, c.is_founding, v_num, c.is_founding,
        case when c.is_founding
             then (c.first_delivery_date + make_interval(months => (f->>'price_lock_months')::int))::date end,
        case when c.is_founding then pl.price_per_meal_cents end,
        case when c.is_founding
             then c.first_delivery_date + 7 * ((f->>'free_delivery_weeks')::int - 1) end,
        c.first_delivery_date, p_gateway, p_gateway_customer, p_gateway_subscription)
  returning * into s;

  insert into payments(customer_id, subscription_id, checkout_id, amount_cents, status, gateway,
                       gateway_ref, description, weeks_covered, paid_at, recorded_by)
  values (cu.id, s.id, c.id, p_amount_cents, 'paid', p_gateway, p_ref,
          case when c.is_founding then f->>'name' || ': ' || c.weeks || ' weeks upfront'
               else pl.name || ': first week' end,
          c.weeks, app_now(), p_actor)
  returning id into v_pay;

  v_dates := add_paid_weeks(s.id, c.weeks, v_pay);

  if jsonb_array_length(c.picks) > 0 then
    select id into v_first_order from orders where subscription_id = s.id and delivery_date = v_dates[1];
    for it in select * from jsonb_array_elements(c.picks) loop
      insert into order_items(order_id, dish_id, quantity)
      values (v_first_order, (it->>'dish_id')::uuid, (it->>'quantity')::int);
    end loop;
    update orders set picks_confirmed_at = app_now(), picks_source = 'customer' where id = v_first_order;
  end if;

  if c.is_founding then
    insert into credits(customer_id, amount_cents) values (cu.id, (f->>'credit_cents')::int)
    on conflict (customer_id) do nothing;
  end if;

  update checkouts set status = 'paid', paid_at = app_now(), gateway = p_gateway, gateway_ref = p_ref,
         customer_id = cu.id, subscription_id = s.id where id = c.id returning * into c;
  update waitlist set status = 'converted' where email = c.email;

  perform enqueue_email(c.email, 'payment_confirmation',
    jsonb_build_object('checkout', checkout_summary(c)), 'pay:' || c.id);
  perform enqueue_email(c.email, 'guides', jsonb_build_object('name', cu.name),
    'guides:' || cu.id, app_now() + interval '10 minutes');
  perform audit(p_actor, 'payment_confirmed', 'checkout', c.id::text,
    jsonb_build_object('gateway', p_gateway, 'ref', p_ref, 'amount', p_amount_cents));

  return jsonb_build_object('ok', true, 'checkout', checkout_summary(c));
end $$;

-- A recurring weekly payment from the gateway adds the next paid Tuesday.
create or replace function record_renewal(p_gateway text, p_subscription_ref text, p_ref text,
                                          p_amount_cents int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s subscriptions; v_pay uuid; v_dates date[]; nxt jsonb;
begin
  select * into s from subscriptions where gateway_subscription_ref = p_subscription_ref for update;
  if s.id is null then return jsonb_build_object('ok', false, 'error', 'unknown_subscription'); end if;
  if exists (select 1 from payments where gateway = p_gateway and gateway_ref = p_ref) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  nxt := next_week_charge(s.id);
  insert into payments(customer_id, subscription_id, amount_cents, status, gateway, gateway_ref,
                       description, weeks_covered, paid_at)
  values (s.customer_id, s.id, p_amount_cents, 'paid', p_gateway, p_ref, 'Weekly renewal', 1, app_now())
  returning id into v_pay;
  v_dates := add_paid_weeks(s.id, 1, v_pay);
  if p_amount_cents is distinct from (nxt->>'total_cents')::int then
    perform audit(null, 'renewal_amount_mismatch', 'subscription', s.id::text,
                  jsonb_build_object('expected', nxt->'total_cents', 'received', p_amount_cents));
  end if;
  return jsonb_build_object('ok', true, 'delivery_date', v_dates[1]);
end $$;

create or replace function record_failed_payment(p_gateway text, p_subscription_ref text, p_ref text,
                                                 p_amount_cents int)
returns void language plpgsql security definer set search_path = public as $$
declare s subscriptions;
begin
  select * into s from subscriptions where gateway_subscription_ref = p_subscription_ref;
  if s.id is null then return; end if;
  insert into payments(customer_id, subscription_id, amount_cents, status, gateway, gateway_ref, description)
  values (s.customer_id, s.id, p_amount_cents, 'failed', p_gateway, p_ref, 'Weekly renewal failed')
  on conflict (gateway, gateway_ref) do nothing;
end $$;
