-- FAMESA Ready: functions the website calls (public pages, checkout, account)

-- ---------------------------------------------------------------- public pages
-- Everything the public pages render comes from here: one source, edited in admin.
create or replace function get_site() returns jsonb
language plpgsql security definer set search_path = public as $$
declare f jsonb := cfg('founding'); fp plans;
begin
  perform expire_holds();
  select * into fp from plans where slug = f->>'plan_slug';
  return jsonb_build_object(
    'brand', cfg('brand'),
    'delivery', cfg('delivery'),
    'schedule', cfg('schedule') - 'first_delivery_date',
    'eat_first', cfg('eat_first'),
    'allergens', cfg('allergens'),
    'guarantee', cfg('guarantee'),
    'founding', (f - 'cap') || jsonb_build_object(
        'status', founding_status() - 'held' - 'held_all' - 'capacity_left' - 'paid',
        'upfront_cents', (f->>'commitment_weeks')::int * fp.meals_per_week * fp.price_per_meal_cents,
        'cap', (f->>'cap')::int),
    'plans', (select jsonb_agg(plan_json(p) order by p.sort) from plans p where p.active),
    'checkout_open', cfg('payment')->>'gateway' <> 'not_configured',
    'capacity_open', (founding_status()->>'capacity_left')::int > 0,
    'menu_month', (select month from menus
                   where status = 'published' and month = date_trunc('month', next_delivery_date())::date));
end $$;

-- Checkout needs the operational date; public teaser pages do not show it.
create or replace function get_checkout_context() returns jsonb
language plpgsql security definer set search_path = public as $$
declare d date := next_delivery_date();
begin
  return jsonb_build_object(
    'first_delivery_date', d,
    'window_closes_at', window_close_at(d),
    'menu', menu_json(date_trunc('month', d)::date, d),
    'menu_announced', exists (select 1 from menus where month = date_trunc('month', d)::date and status = 'announced'),
    'max_per_dish', nullif(cfg('policies')->>'max_per_dish', '')::int);
end $$;

-- An announced menu shows names and descriptions only. Ingredients and allergens appear when it is published.
create or replace function announced_menu_json(p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'month', m.month, 'champion_label', m.champion_label, 'announced', true,
    'dishes', coalesce((select jsonb_agg(jsonb_build_object('slot', d.slot,
                          'slot_label', slot_label(d.slot, m.champion_label),
                          'name', d.name, 'description', d.description) order by slot_order(d.slot))
                        from dishes d where d.menu_month = m.month and d.name <> ''), '[]'))
  from menus m where m.month = p_month and m.status = 'announced'
$$;

create or replace function get_menu() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    menu_json(date_trunc('month', next_delivery_date())::date),
    announced_menu_json(date_trunc('month', next_delivery_date())::date),
    (select menu_json(m.month) from menus m where m.status = 'published' order by m.month desc limit 1),
    (select announced_menu_json(m.month) from menus m where m.status = 'announced' order by m.month desc limit 1))
$$;

-- The page a container's QR code opens.
create or replace function get_dish(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select dish_json(d, m.champion_label) || jsonb_build_object('month', m.month)
  from dishes d join menus m on m.month = d.menu_month
  where d.id = p_id and m.status = 'published'
$$;

create or replace function get_guides() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', slug, 'title', title, 'summary', summary,
                                               'body', body) order by sort), '[]')
  from guides
$$;

create or replace function join_waitlist(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p->>'email', '')));
  v_name text := btrim(coalesce(p->>'name', ''));
  w waitlist; pos int;
begin
  if not rate_limit('waitlist', 10, interval '10 minutes') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if length(v_name) < 2 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_details');
  end if;
  insert into waitlist(name, email, phone, plan_interest, reason)
  values (v_name, v_email, nullif(btrim(coalesce(p->>'phone', '')), ''),
          nullif(p->>'plan_interest', ''), nullif(p->>'reason', ''))
  on conflict (email) do update set name = excluded.name,
         phone = coalesce(excluded.phone, waitlist.phone),
         plan_interest = coalesce(excluded.plan_interest, waitlist.plan_interest),
         status = case when waitlist.status = 'removed' then 'waiting' else waitlist.status end
  returning * into w;
  select count(*) into pos from waitlist
   where status = 'waiting' and (created_at, id) <= (w.created_at, w.id);
  return jsonb_build_object('ok', true, 'position', greatest(pos, 1));
end $$;

-- ---------------------------------------------------------------- account
create or replace function my_customer() returns customers
language plpgsql security definer set search_path = public as $$
declare e text := current_email(); cu customers;
begin
  if e is null then return null; end if;
  select * into cu from customers where email = e;
  if cu.id is not null and cu.user_id is null then
    update customers set user_id = auth.uid() where id = cu.id;
  end if;
  return cu;
end $$;

create or replace function order_json(o orders) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'delivery_date', o.delivery_date, 'status', o.status,
    'meals_total', o.meals_total, 'subtotal_cents', o.subtotal_cents,
    'delivery_fee_cents', o.delivery_fee_cents, 'total_cents', o.total_cents,
    'address', o.address, 'picks_confirmed', o.picks_confirmed_at is not null,
    'picks_source', o.picks_source, 'delivered_at', o.delivered_at,
    'window_opens_at', window_open_at(o.delivery_date),
    'window_closes_at', window_close_at(o.delivery_date),
    'window_state', case when app_now() < window_open_at(o.delivery_date) then 'upcoming'
                         when app_now() < window_close_at(o.delivery_date) then 'open'
                         else 'closed' end,
    'items', coalesce((select jsonb_agg(jsonb_build_object('dish_id', d.id, 'name', d.name,
                 'quantity', oi.quantity, 'eat_first', (select e from jsonb_array_elements(cfg('eat_first')) e
                                                        where e->>'key' = d.eat_first),
                 'rating', (select r.rating from dish_ratings r where r.order_id = o.id and r.dish_id = d.id))
                 order by slot_order(d.slot))
               from order_items oi join dishes d on d.id = oi.dish_id where oi.order_id = o.id), '[]'))
$$;

create or replace function credit_json(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cr credits; f jsonb := cfg('founding'); done int; need int;
begin
  select * into cr from credits where customer_id = p_customer;
  if cr.id is null then return null; end if;
  need := (f->>'credit_unlock_weeks')::int;
  -- Progress counts paid weeks as each Tuesday arrives: "Week 2 of 4".
  select count(*) into done from orders
   where customer_id = p_customer and status <> 'cancelled' and delivery_date <= local_today();
  return jsonb_build_object(
    'amount_cents', cr.amount_cents, 'status', cr.status,
    'weeks_done', least(done, need), 'weeks_needed', need,
    'unlocked_at', cr.unlocked_at, 'expires_at', cr.expires_at, 'redeemed_at', cr.redeemed_at,
    'min_guests', (f->>'credit_min_guests')::int,
    'book_url', nullif(cfg('brand')->>'family_table_url', ''));
end $$;

create or replace function my_account() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cu customers; s subscriptions; pl plans; nxt orders; prev orders;
begin
  if current_email() is null then
    return jsonb_build_object('signed_in', false);
  end if;
  cu := my_customer();
  if cu.id is null then
    return jsonb_build_object('signed_in', true, 'email', current_email(), 'customer', null,
                              'is_staff', is_staff());
  end if;
  select * into s from subscriptions where customer_id = cu.id order by (status = 'active') desc, created_at desc limit 1;
  select * into pl from plans where slug = s.plan_slug;
  -- The order the customer should be thinking about: the next Tuesday not yet delivered.
  select * into nxt from orders where customer_id = cu.id and status in ('paid', 'out_for_delivery')
    and delivery_date >= local_today() order by delivery_date limit 1;
  select * into prev from orders o where customer_id = cu.id and nxt.id is not null
    and o.delivery_date < nxt.delivery_date
    and exists (select 1 from order_items oi where oi.order_id = o.id)
    order by o.delivery_date desc limit 1;
  return jsonb_build_object(
    'signed_in', true, 'email', cu.email, 'is_staff', is_staff(), 'now', app_now(),
    'customer', jsonb_build_object('name', cu.name, 'phone', cu.phone, 'address_line1', cu.address_line1,
        'unit', cu.unit, 'city', cu.city, 'postal_code', cu.postal_code,
        'delivery_notes', cu.delivery_notes, 'allergen_flags', to_jsonb(cu.allergen_flags),
        'allergen_notes', cu.allergen_notes, 'start_date', cu.start_date),
    'subscription', jsonb_build_object('plan', plan_json(pl), 'is_founding', s.is_founding,
        'founding_number', s.founding_number, 'price_lock', s.price_lock,
        'price_lock_until', s.price_lock_until, 'free_delivery_until', s.free_delivery_until,
        'status', s.status, 'start_date', s.start_date,
        'weeks_paid', (select count(*) from orders o where o.subscription_id = s.id and o.status <> 'cancelled'),
        'next_charge', case when s.status = 'active' then next_week_charge(s.id) end),
    'next_order', case when nxt.id is not null then order_json(nxt) end,
    'next_menu', case when nxt.id is not null
                      then menu_json(date_trunc('month', nxt.delivery_date)::date, nxt.delivery_date) end,
    'can_repeat', prev.id is not null,
    'upcoming', coalesce((select jsonb_agg(order_json(o) order by o.delivery_date) from orders o
                 where o.customer_id = cu.id and o.status <> 'cancelled'
                   and o.delivery_date >= local_today()), '[]'),
    'past', coalesce((select jsonb_agg(order_json(o) order by o.delivery_date desc) from
                 (select * from orders where customer_id = cu.id and status <> 'cancelled'
                    and delivery_date < local_today() order by delivery_date desc limit 12) o), '[]'),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('amount_cents', p.amount_cents,
                   'status', p.status, 'description', p.description, 'paid_at', p.paid_at,
                   'created_at', p.created_at) order by p.created_at desc)
                 from payments p where p.customer_id = cu.id), '[]'),
    'credit', credit_json(cu.id),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('status', g.status, 'claim_date', g.claim_date,
                   'order_id', g.order_id, 'dish_id', g.dish_id,
                   'dish', (select name from dishes d where d.id = g.dish_id),
                   'replacement_date', g.replacement_date) order by g.created_at desc)
                 from guarantee_claims g where g.customer_id = cu.id), '[]'),
    'max_per_dish', nullif(cfg('policies')->>'max_per_dish', '')::int);
end $$;

-- Saves picks for one Tuesday. Every rule is checked here, not in the browser.
create or replace function save_picks(p_order uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cu customers; o orders; v_month date; v_err jsonb; it jsonb;
begin
  cu := my_customer();
  if cu.id is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into o from orders where id = p_order and customer_id = cu.id for update;
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if o.status <> 'paid' then return jsonb_build_object('ok', false, 'error', 'order_locked'); end if;
  if app_now() >= window_close_at(o.delivery_date) then
    return jsonb_build_object('ok', false, 'error', 'window_closed');
  end if;
  if app_now() < window_open_at(o.delivery_date) then
    return jsonb_build_object('ok', false, 'error', 'window_not_open',
                              'opens_at', window_open_at(o.delivery_date));
  end if;
  v_month := date_trunc('month', o.delivery_date)::date;
  if not exists (select 1 from menus where month = v_month and status = 'published') then
    return jsonb_build_object('ok', false, 'error', 'menu_not_published');
  end if;
  v_err := validate_picks(p_items, v_month, o.delivery_date, o.meals_total, o.id);
  if v_err is not null then return v_err; end if;
  delete from order_items where order_id = o.id;
  for it in select * from jsonb_array_elements(p_items) loop
    insert into order_items(order_id, dish_id, quantity)
    values (o.id, (it->>'dish_id')::uuid, (it->>'quantity')::int);
  end loop;
  update orders set picks_confirmed_at = app_now(), picks_source = 'customer' where id = o.id
    returning * into o;
  return jsonb_build_object('ok', true, 'order', order_json(o));
end $$;

-- Last week's picks mapped onto a Tuesday's menu (dishes that carried over keep their root).
create or replace function last_week_items(p_customer uuid, p_order orders) returns jsonb
language sql stable security definer set search_path = public as $$
  with prev as (
    select o.id from orders o
    where o.customer_id = p_customer and o.delivery_date < p_order.delivery_date
      and exists (select 1 from order_items oi where oi.order_id = o.id)
    order by o.delivery_date desc limit 1)
  select coalesce(jsonb_agg(jsonb_build_object('dish_id', nd.id, 'quantity', oi.quantity)), '[]')
  from prev join order_items oi on oi.order_id = prev.id
  join dishes od on od.id = oi.dish_id
  join dishes nd on nd.root_id = od.root_id
                and nd.menu_month = date_trunc('month', p_order.delivery_date)::date
$$;

-- One tap: repeat last week. If a dish has left the menu, the customer finishes the picks.
create or replace function repeat_last_week(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cu customers; o orders; items jsonb; total int; res jsonb;
begin
  cu := my_customer();
  if cu.id is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into o from orders where id = p_order and customer_id = cu.id;
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  items := last_week_items(cu.id, o);
  select coalesce(sum((i->>'quantity')::int), 0) into total from jsonb_array_elements(items) i;
  if total = 0 then return jsonb_build_object('ok', false, 'error', 'nothing_to_repeat'); end if;
  if total <> o.meals_total then
    return jsonb_build_object('ok', false, 'error', 'menu_changed', 'items', items);
  end if;
  res := save_picks(p_order, items);
  if (res->>'ok')::boolean then
    update orders set picks_source = 'repeat' where id = o.id;
  elsif res->>'error' = 'dish_sold_out' then
    res := res || jsonb_build_object('items', items);
  end if;
  return res;
end $$;

create or replace function rate_dish(p_order uuid, p_dish uuid, p_rating int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cu customers; o orders;
begin
  cu := my_customer();
  if cu.id is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into o from orders where id = p_order and customer_id = cu.id;
  if o.id is null or p_rating not between 1 and 5
     or not exists (select 1 from order_items where order_id = o.id and dish_id = p_dish) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if o.status <> 'delivered' and o.delivery_date > local_today() then
    return jsonb_build_object('ok', false, 'error', 'not_delivered_yet');
  end if;
  insert into dish_ratings(order_id, dish_id, customer_id, rating) values (o.id, p_dish, cu.id, p_rating)
  on conflict (order_id, dish_id) do update set rating = excluded.rating, created_at = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function request_guarantee(p_order uuid, p_dish uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cu customers; o orders;
begin
  cu := my_customer();
  if cu.id is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into o from orders where id = p_order and customer_id = cu.id;
  if o.id is null or not exists (select 1 from order_items where order_id = o.id and dish_id = p_dish) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if exists (select 1 from guarantee_claims where order_id = o.id and dish_id = p_dish) then
    return jsonb_build_object('ok', false, 'error', 'already_reported');
  end if;
  insert into guarantee_claims(customer_id, order_id, dish_id, claim_date, reason)
  values (cu.id, o.id, p_dish, local_today(), left(btrim(coalesce(p_reason, '')), 1000));
  return jsonb_build_object('ok', true);
end $$;

create or replace function update_my_details(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cu customers; v_postal text; flags text[];
begin
  cu := my_customer();
  if cu.id is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if p ? 'address_line1' then
    v_postal := normalize_postal(p->>'postal_code');
    if length(btrim(coalesce(p->>'address_line1', ''))) < 3 or v_postal is null
       or not in_delivery_area(coalesce(p->>'city', 'Winnipeg'), v_postal) then
      return jsonb_build_object('ok', false, 'error', 'out_of_area');
    end if;
    update customers set address_line1 = btrim(p->>'address_line1'),
      unit = nullif(btrim(coalesce(p->>'unit', '')), ''), postal_code = v_postal where id = cu.id;
  end if;
  if p ? 'phone' then
    if length(regexp_replace(p->>'phone', '[^0-9]', '', 'g')) < 10 then
      return jsonb_build_object('ok', false, 'error', 'invalid_details');
    end if;
    update customers set phone = regexp_replace(p->>'phone', '[^0-9+]', '', 'g') where id = cu.id;
  end if;
  if p ? 'delivery_notes' then
    update customers set delivery_notes = nullif(left(btrim(p->>'delivery_notes'), 500), '') where id = cu.id;
  end if;
  if p ? 'allergen_flags' then
    select coalesce(array_agg(x), '{}') into flags from jsonb_array_elements_text(p->'allergen_flags') x;
    update customers set allergen_flags = flags,
      allergen_notes = nullif(left(btrim(coalesce(p->>'allergen_notes', '')), 500), '') where id = cu.id;
  end if;
  select * into cu from customers where id = cu.id;
  -- The new address applies to Tuesdays whose Friday close has not passed. Locked orders keep theirs.
  update orders set address = customer_address(cu)
   where customer_id = cu.id and status = 'paid' and app_now() < window_close_at(delivery_date);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- automations
-- Run every few minutes by the scheduler. Each email has a key so it is queued once.
create or replace function run_scheduled_tasks() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o record; cr record; f jsonb := cfg('founding'); pol jsonb := cfg('policies');
  n_emails int := 0; n_unlocked int := 0; n_default int := 0; before int;
  remind_hours int := coalesce((pol->>'closing_reminder_hours')::int, 12);
  items jsonb; total int;
begin
  perform expire_holds();
  select count(*) into before from email_outbox;

  for o in
    select ord.*, cu.email, cu.name from orders ord join customers cu on cu.id = ord.customer_id
    where ord.status = 'paid' and ord.delivery_date >= local_today()
      and ord.delivery_date <= local_today() + 8
  loop
    if o.picks_confirmed_at is null
       and exists (select 1 from menus where status = 'published'
                   and month = date_trunc('month', o.delivery_date)::date) then
      -- Order window open (Wednesday)
      if app_now() >= window_open_at(o.delivery_date) and app_now() < window_close_at(o.delivery_date) then
        perform enqueue_email(o.email, 'window_open', jsonb_build_object('name', o.name,
          'delivery_date', o.delivery_date, 'closes_at', window_close_at(o.delivery_date)), 'wo:' || o.id);
      end if;
      -- Closing reminder (Friday) for anyone who has not picked
      if app_now() >= window_close_at(o.delivery_date) - make_interval(hours => remind_hours)
         and app_now() < window_close_at(o.delivery_date) then
        perform enqueue_email(o.email, 'window_closing', jsonb_build_object('name', o.name,
          'delivery_date', o.delivery_date, 'closes_at', window_close_at(o.delivery_date)), 'wc:' || o.id);
      end if;
      -- After the close: only if Anthony has approved it, repeat last week's picks.
      if app_now() >= window_close_at(o.delivery_date) and pol->>'default_picks' = 'repeat_last_week' then
        select last_week_items(o.customer_id, ord) into items from orders ord where ord.id = o.id;
        select coalesce(sum((i->>'quantity')::int), 0) into total from jsonb_array_elements(items) i;
        if total = o.meals_total and validate_picks(items, date_trunc('month', o.delivery_date)::date,
                                                    o.delivery_date, o.meals_total, o.id) is null then
          insert into order_items(order_id, dish_id, quantity)
          select o.id, (i->>'dish_id')::uuid, (i->>'quantity')::int from jsonb_array_elements(items) i;
          update orders set picks_confirmed_at = app_now(), picks_source = 'default' where id = o.id;
          n_default := n_default + 1;
        end if;
      end if;
    end if;
    -- Delivery reminder (Monday morning)
    if app_now() >= ((o.delivery_date - 1)::timestamp + time '09:00') at time zone tz()
       and local_today() < o.delivery_date then
      perform enqueue_email(o.email, 'delivery_reminder', jsonb_build_object('name', o.name,
        'delivery_date', o.delivery_date, 'address', o.address), 'dr:' || o.id);
    end if;
  end loop;

  -- Week 1 check-in: two days after a customer's first delivery, ask for ratings.
  for o in
    select ord.id, ord.delivery_date, cu.email, cu.name, cu.id as cid
    from orders ord join customers cu on cu.id = ord.customer_id
    where ord.status <> 'cancelled' and ord.delivery_date = cu.start_date
      and app_now() >= ((ord.delivery_date + 2)::timestamp + time '10:00') at time zone tz()
      and ord.delivery_date >= local_today() - 14
  loop
    perform enqueue_email(o.email, 'week1_checkin', jsonb_build_object('name', o.name), 'w1:' || o.cid);
  end loop;

  -- Credit unlocks after the required paid weeks have been delivered; expires 6 months later.
  for cr in
    select c.*, cu.email, cu.name from credits c join customers cu on cu.id = c.customer_id
    where c.status = 'locked'
      and (select count(*) from orders ord where ord.customer_id = c.customer_id
             and ord.status <> 'cancelled'
             and (ord.status = 'delivered' or ord.delivery_date < local_today()))
          >= (f->>'credit_unlock_weeks')::int
  loop
    update credits set status = 'unlocked', unlocked_at = app_now(),
      expires_at = app_now() + make_interval(months => (f->>'credit_expiry_months')::int)
    where id = cr.id;
    perform enqueue_email(cr.email, 'credit_unlocked', jsonb_build_object('name', cr.name,
      'amount_cents', cr.amount_cents,
      'expires_at', app_now() + make_interval(months => (f->>'credit_expiry_months')::int)), 'cu:' || cr.id);
    n_unlocked := n_unlocked + 1;
  end loop;
  update credits set status = 'expired' where status = 'unlocked' and expires_at <= app_now();

  select count(*) - before into n_emails from email_outbox;
  return jsonb_build_object('emails_queued', n_emails, 'credits_unlocked', n_unlocked,
                            'default_picks_applied', n_default);
end $$;

-- The email sender takes a batch, sends it, then reports each result.
create or replace function outbox_claim(p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare rows jsonb;
begin
  with picked as (
    select id from email_outbox
    where status = 'pending' and send_after <= app_now() and attempts < 5
      -- The guides email waits until every guide has been written, so nobody is sent an empty guide.
      and (template <> 'guides' or not exists (select 1 from guides where btrim(body) = ''))
    order by created_at limit p_limit for update skip locked),
  upd as (
    update email_outbox e set attempts = attempts + 1 from picked where e.id = picked.id
    returning e.id, e.to_email, e.template, e.payload)
  select coalesce(jsonb_agg(to_jsonb(upd)), '[]') into rows from upd;
  return jsonb_build_object('emails', rows, 'site', get_site(), 'guides', get_guides(),
    'first_delivery_date', cfg('schedule')->>'first_delivery_date');
end $$;

create or replace function outbox_done(p_id uuid, p_ok boolean, p_ref text, p_error text) returns void
language sql security definer set search_path = public as $$
  update email_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'pending' end,
    sent_at = case when p_ok then now() end,
    provider_ref = coalesce(p_ref, provider_ref),
    last_error = case when p_ok then null else left(p_error, 500) end,
    send_after = case when p_ok then send_after else now() + interval '10 minutes' end
  where id = p_id
$$;
