-- FAMESA Ready: admin functions. Every one starts with require_staff().

-- ---------------------------------------------------------------- settings (one source)
create or replace function admin_get_settings() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return jsonb_build_object(
    'settings', (select jsonb_object_agg(key, value) from settings),
    'plans', (select jsonb_agg(plan_json(p) || jsonb_build_object('active', p.active) order by p.sort) from plans p),
    'guides', get_guides(),
    'staff', (select jsonb_agg(jsonb_build_object('email', email, 'name', name) order by email) from staff));
end $$;

create or replace function admin_save_setting(p_key text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); old jsonb;
begin
  select value into old from settings where key = p_key;
  if old is null then
    return jsonb_build_object('ok', false, 'error', 'unknown_setting');
  end if;
  if jsonb_typeof(p_value) is distinct from jsonb_typeof(old) then
    return jsonb_build_object('ok', false, 'error', 'wrong_shape');
  end if;
  update settings set value = p_value, updated_at = now(), updated_by = actor where key = p_key;
  perform audit(actor, 'setting_changed', 'settings', p_key, jsonb_build_object('before', old, 'after', p_value));
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_save_plan(p_slug text, p_name text, p_meals int, p_price_cents int,
                                           p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); old plans;
begin
  select * into old from plans where slug = p_slug;
  if old.slug is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_meals < 1 or p_price_cents < 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update plans set name = p_name, meals_per_week = p_meals, price_per_meal_cents = p_price_cents,
                   active = p_active where slug = p_slug;
  perform audit(actor, 'plan_changed', 'plans', p_slug, jsonb_build_object('before', to_jsonb(old),
    'after', jsonb_build_object('name', p_name, 'meals', p_meals, 'price_cents', p_price_cents, 'active', p_active)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_save_guide(p_slug text, p_title text, p_summary text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor text := require_staff();
begin
  update guides set title = p_title, summary = coalesce(p_summary, ''), body = coalesce(p_body, ''),
                    updated_at = now() where slug = p_slug;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform audit(actor, 'guide_changed', 'guides', p_slug, null);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- menu editor
create or replace function admin_menu(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m menus;
begin
  perform require_staff();
  select * into m from menus where month = p_month;
  return jsonb_build_object(
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', month, 'status', status) order by month desc), '[]') from menus),
    'menu', case when m.month is null then null else jsonb_build_object(
      'month', m.month, 'status', m.status, 'champion_label', m.champion_label,
      'dishes', (select jsonb_agg(dish_json(d, m.champion_label)
                   || jsonb_build_object('portion_cap', d.portion_cap, 'closed', d.closed,
                        'eat_first_key', d.eat_first,
                        'orders_total', (select coalesce(sum(oi.quantity), 0) from order_items oi where oi.dish_id = d.id),
                        'rating_avg', (select round(avg(r.rating), 2) from dish_ratings r where r.dish_id = d.id),
                        'rating_count', (select count(*) from dish_ratings r where r.dish_id = d.id))
                   order by slot_order(d.slot))
                 from dishes d where d.menu_month = m.month)) end);
end $$;

-- Creates the month's 8 slots. Nothing is pre-filled unless seasonal dishes carry over
-- within the same quarter.
create or replace function admin_create_menu(p_month date, p_carry_seasonal boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor text := require_staff();
  v_month date := date_trunc('month', p_month)::date;
  prev date := (v_month - interval '1 month')::date;
  has_prev boolean; slot_name text; src dishes; new_id uuid;
begin
  if exists (select 1 from menus where month = v_month) then
    return jsonb_build_object('ok', false, 'error', 'exists');
  end if;
  has_prev := exists (select 1 from menus where month < v_month);
  -- With no previous month there is no earned Champion: the slot is the "Chef's Pick" stand-in.
  insert into menus(month, champion_label)
  values (v_month, case when has_prev then 'Champion' else 'Chef''s Pick' end);
  foreach slot_name in array array['champion','new_1','new_2','new_3',
      'seasonal_vegan','seasonal_pasta','seasonal_land','seasonal_sea'] loop
    src := null;
    if p_carry_seasonal and slot_name like 'seasonal_%'
       and date_trunc('quarter', prev) = date_trunc('quarter', v_month) then
      select * into src from dishes where menu_month = prev and slot = slot_name and name <> '';
    end if;
    new_id := gen_random_uuid();
    if src.id is not null then
      insert into dishes(id, root_id, menu_month, slot, name, description, ingredients, allergens,
        allergens_declared, calories, protein_g, carbs_g, fat_g, eat_first, reheat_steps,
        best_before_days, photo_url, portion_cap)
      values (new_id, src.root_id, v_month, slot_name, src.name, src.description, src.ingredients,
        src.allergens, src.allergens_declared, src.calories, src.protein_g, src.carbs_g, src.fat_g,
        src.eat_first, src.reheat_steps, src.best_before_days, src.photo_url, src.portion_cap);
    else
      insert into dishes(id, root_id, menu_month, slot) values (new_id, new_id, v_month, slot_name);
    end if;
  end loop;
  perform audit(actor, 'menu_created', 'menus', v_month::text, null);
  return jsonb_build_object('ok', true, 'month', v_month);
end $$;

create or replace function admin_save_dish(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); d dishes; flags text[];
begin
  select * into d from dishes where id = (p->>'id')::uuid;
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if nullif(p->>'eat_first', '') is not null and not exists
     (select 1 from jsonb_array_elements(cfg('eat_first')) e where e->>'key' = p->>'eat_first') then
    return jsonb_build_object('ok', false, 'error', 'invalid_eat_first');
  end if;
  select coalesce(array_agg(x), '{}') into flags from jsonb_array_elements_text(coalesce(p->'allergens', '[]')) x;
  update dishes set
    name = btrim(coalesce(p->>'name', '')),
    description = btrim(coalesce(p->>'description', '')),
    ingredients = btrim(coalesce(p->>'ingredients', '')),
    allergens = flags,
    allergens_declared = coalesce((p->>'allergens_declared')::boolean, false),
    calories = nullif(p->>'calories', '')::int,
    protein_g = nullif(p->>'protein_g', '')::numeric,
    carbs_g = nullif(p->>'carbs_g', '')::numeric,
    fat_g = nullif(p->>'fat_g', '')::numeric,
    eat_first = nullif(p->>'eat_first', ''),
    reheat_steps = btrim(coalesce(p->>'reheat_steps', '')),
    best_before_days = nullif(p->>'best_before_days', '')::int,
    photo_url = nullif(btrim(coalesce(p->>'photo_url', '')), ''),
    portion_cap = nullif(p->>'portion_cap', '')::int,
    closed = coalesce((p->>'closed')::boolean, false)
  where id = d.id;
  perform audit(actor, 'dish_saved', 'dishes', d.id::text, jsonb_build_object('name', p->>'name', 'slot', d.slot));
  return jsonb_build_object('ok', true);
end $$;

-- Publishing checks that all 8 slots are complete. Returns what is missing otherwise.
create or replace function admin_publish_menu(p_month date, p_publish boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); missing jsonb;
begin
  if not exists (select 1 from menus where month = p_month) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_publish then
    select jsonb_agg(jsonb_build_object('slot', slot, 'missing',
        concat_ws(', ', case when name = '' then 'name' end,
                        case when ingredients = '' then 'ingredients' end,
                        case when not allergens_declared then 'allergen declaration' end,
                        case when eat_first is null then 'eat-first guidance' end))
        order by slot_order(slot))
      into missing from dishes
     where menu_month = p_month
       and (name = '' or ingredients = '' or not allergens_declared or eat_first is null);
    if missing is not null then
      return jsonb_build_object('ok', false, 'error', 'incomplete', 'missing', missing);
    end if;
  end if;
  update menus set status = case when p_publish then 'published' else 'draft' end,
                   published_at = case when p_publish then now() end where month = p_month;
  perform audit(actor, case when p_publish then 'menu_published' else 'menu_unpublished' end,
                'menus', p_month::text, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_set_champion_label(p_month date, p_label text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  update menus set champion_label = btrim(p_label) where month = p_month and btrim(p_label) <> '';
  return jsonb_build_object('ok', found);
end $$;

-- Last month's ratings and order counts, ranked: the data that picks the Champion.
create or replace function admin_dish_stats(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(x order by (x->>'orders_total')::int desc, (x->>'rating_avg')::numeric desc nulls last)
    from (select jsonb_build_object('id', d.id, 'name', d.name, 'slot', d.slot,
            'orders_total', (select coalesce(sum(oi.quantity), 0) from order_items oi where oi.dish_id = d.id),
            'rating_avg', (select round(avg(r.rating), 2) from dish_ratings r where r.dish_id = d.id),
            'rating_count', (select count(*) from dish_ratings r where r.dish_id = d.id)) x
          from dishes d where d.menu_month = p_month and d.name <> '') q), '[]');
end $$;

-- Copies a dish from an earlier month into this month's Champion slot, unchanged.
create or replace function admin_carry_champion(p_month date, p_source uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); src dishes;
begin
  select * into src from dishes where id = p_source;
  if src.id is null or not exists (select 1 from dishes where menu_month = p_month and slot = 'champion') then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if exists (select 1 from order_items oi join dishes d on d.id = oi.dish_id
             where d.menu_month = p_month and d.slot = 'champion') then
    return jsonb_build_object('ok', false, 'error', 'already_ordered');
  end if;
  update dishes set root_id = src.root_id, name = src.name, description = src.description,
    ingredients = src.ingredients, allergens = src.allergens, allergens_declared = src.allergens_declared,
    calories = src.calories, protein_g = src.protein_g, carbs_g = src.carbs_g, fat_g = src.fat_g,
    eat_first = src.eat_first, reheat_steps = src.reheat_steps, best_before_days = src.best_before_days,
    photo_url = src.photo_url, portion_cap = src.portion_cap
  where menu_month = p_month and slot = 'champion';
  update menus set champion_label = 'Champion' where month = p_month;
  perform audit(actor, 'champion_carried', 'menus', p_month::text, jsonb_build_object('from', src.id, 'name', src.name));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- weekly operations
create or replace function admin_delivery_dates() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return jsonb_build_object('next', next_delivery_date(), 'today', local_today(),
    'dates', coalesce((select jsonb_agg(d order by d) from
        (select distinct delivery_date d from orders where status <> 'cancelled') q), '[]'));
end $$;

-- Production sheet for one Tuesday: portions per dish, totals, allergen flags, pack list.
create or replace function admin_production(p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_month date := date_trunc('month', p_date)::date; m menus;
begin
  perform require_staff();
  select * into m from menus where month = v_month;
  return jsonb_build_object(
    'delivery_date', p_date,
    'locked', app_now() >= window_close_at(p_date),
    'closes_at', window_close_at(p_date),
    'orders', (select count(*) from orders where delivery_date = p_date and status <> 'cancelled'),
    'meals_paid', (select coalesce(sum(meals_total), 0) from orders where delivery_date = p_date and status <> 'cancelled'),
    'meals_picked', (select coalesce(sum(oi.quantity), 0) from order_items oi join orders o on o.id = oi.order_id
                     where o.delivery_date = p_date and o.status <> 'cancelled'),
    'dishes', coalesce((select jsonb_agg(jsonb_build_object(
          'id', d.id, 'slot_label', slot_label(d.slot, m.champion_label), 'name', d.name,
          'portions', dish_allocated(d.id, p_date), 'portion_cap', d.portion_cap, 'closed', d.closed,
          'at_cap', d.portion_cap is not null and dish_allocated(d.id, p_date) >= d.portion_cap,
          'allergens', to_jsonb(d.allergens), 'contains', dish_json(d, m.champion_label)->>'contains',
          'ingredients', d.ingredients, 'eat_first', dish_json(d, m.champion_label)->'eat_first',
          'best_before_days', d.best_before_days) order by slot_order(d.slot))
        from dishes d where d.menu_month = v_month), '[]'),
    'no_picks', coalesce((select jsonb_agg(jsonb_build_object('order_id', o.id, 'name', cu.name,
          'email', cu.email, 'phone', cu.phone, 'meals', o.meals_total) order by cu.name)
        from orders o join customers cu on cu.id = o.customer_id
        where o.delivery_date = p_date and o.status <> 'cancelled' and o.picks_confirmed_at is null), '[]'),
    -- A customer who flagged an allergen and picked a dish that contains it.
    'allergen_alerts', coalesce((select jsonb_agg(jsonb_build_object('name', cu.name, 'dish', d.name,
          'allergens', (select jsonb_agg(a) from unnest(d.allergens) a where a = any(cu.allergen_flags)),
          'notes', cu.allergen_notes) order by cu.name)
        from orders o join customers cu on cu.id = o.customer_id
        join order_items oi on oi.order_id = o.id join dishes d on d.id = oi.dish_id
        where o.delivery_date = p_date and o.status <> 'cancelled' and d.allergens && cu.allergen_flags), '[]'),
    'pack_list', coalesce((select jsonb_agg(jsonb_build_object('order_id', o.id, 'name', cu.name,
          'route_position', o.route_position, 'meals', o.meals_total,
          'allergen_flags', to_jsonb(cu.allergen_flags), 'allergen_notes', cu.allergen_notes,
          'items', (select coalesce(jsonb_agg(jsonb_build_object('dish_id', d.id, 'name', d.name,
                      'quantity', oi.quantity) order by slot_order(d.slot)), '[]')
                    from order_items oi join dishes d on d.id = oi.dish_id where oi.order_id = o.id))
          order by o.route_position nulls last, o.address->>'postal_code', cu.name)
        from orders o join customers cu on cu.id = o.customer_id
        where o.delivery_date = p_date and o.status <> 'cancelled'), '[]'));
end $$;

-- Tuesday run sheet: one driver, one run.
create or replace function admin_run_sheet(p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return jsonb_build_object('delivery_date', p_date,
    'drops', coalesce((select jsonb_agg(jsonb_build_object(
        'order_id', o.id, 'route_position', o.route_position, 'status', o.status,
        'name', o.address->>'name', 'phone', o.address->>'phone',
        'line1', o.address->>'line1', 'unit', o.address->>'unit',
        'postal_code', o.address->>'postal_code', 'notes', o.address->>'delivery_notes',
        'meals', o.meals_total, 'out_at', o.out_at, 'delivered_at', o.delivered_at)
        order by o.route_position nulls last, o.address->>'postal_code', o.address->>'line1')
      from orders o where o.delivery_date = p_date and o.status <> 'cancelled'), '[]'));
end $$;

create or replace function admin_set_route(p_date date, p_order_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  update orders o set route_position = x.pos
  from unnest(p_order_ids) with ordinality as x(id, pos)
  where o.id = x.id and o.delivery_date = p_date;
  return jsonb_build_object('ok', true);
end $$;

-- "Out for delivery" for the whole run: one tap, one notice per customer.
create or replace function admin_start_run(p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); o record; n int := 0;
begin
  for o in select ord.id, cu.email, cu.name from orders ord join customers cu on cu.id = ord.customer_id
           where ord.delivery_date = p_date and ord.status = 'paid' loop
    update orders set status = 'out_for_delivery', out_at = app_now() where id = o.id;
    perform enqueue_email(o.email, 'out_for_delivery', jsonb_build_object('name', o.name,
      'delivery_date', p_date), 'out:' || o.id);
    n := n + 1;
  end loop;
  perform audit(actor, 'run_started', 'orders', p_date::text, jsonb_build_object('drops', n));
  return jsonb_build_object('ok', true, 'drops', n);
end $$;

create or replace function admin_mark_delivered(p_order uuid, p_delivered boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); o orders; cu customers;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null or o.status = 'cancelled' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into cu from customers where id = o.customer_id;
  if p_delivered then
    update orders set status = 'delivered', delivered_at = app_now() where id = o.id;
    perform enqueue_email(cu.email, 'delivered', jsonb_build_object('name', cu.name,
      'delivery_date', o.delivery_date), 'del:' || o.id);
  else
    update orders set status = case when o.out_at is null then 'paid' else 'out_for_delivery' end,
                      delivered_at = null where id = o.id;
  end if;
  perform audit(actor, case when p_delivered then 'delivered' else 'delivery_undone' end, 'orders', o.id::text, null);
  return jsonb_build_object('ok', true);
end $$;

-- Staff can set picks after the close (for someone who did not pick). Logged.
create or replace function admin_set_picks(p_order uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); o orders; v_err jsonb; it jsonb;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null or o.status <> 'paid' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_err := validate_picks(p_items, date_trunc('month', o.delivery_date)::date, o.delivery_date, o.meals_total, o.id);
  if v_err is not null then return v_err; end if;
  delete from order_items where order_id = o.id;
  for it in select * from jsonb_array_elements(p_items) loop
    insert into order_items(order_id, dish_id, quantity) values (o.id, (it->>'dish_id')::uuid, (it->>'quantity')::int);
  end loop;
  update orders set picks_confirmed_at = app_now(), picks_source = 'staff' where id = o.id;
  perform audit(actor, 'picks_set_by_staff', 'orders', o.id::text, p_items);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- customers, orders, money
create or replace function admin_customers() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', cu.id, 'name', cu.name, 'email', cu.email, 'phone', cu.phone,
      'address', concat_ws(', ', nullif(concat(case when cu.unit is not null then cu.unit || '-' end, cu.address_line1), ''), cu.city, cu.postal_code),
      'delivery_notes', cu.delivery_notes, 'allergen_flags', to_jsonb(cu.allergen_flags),
      'allergen_notes', cu.allergen_notes, 'start_date', cu.start_date, 'status', s.status,
      'subscription_id', s.id, 'plan', pl.name, 'is_founding', s.is_founding,
      'founding_number', s.founding_number, 'price_lock_until', s.price_lock_until,
      'free_delivery_until', s.free_delivery_until,
      'weeks_paid', (select count(*) from orders o where o.customer_id = cu.id and o.status <> 'cancelled'),
      'paid_through', (select max(delivery_date) from orders o where o.customer_id = cu.id and o.status <> 'cancelled'),
      'total_paid_cents', (select coalesce(sum(amount_cents), 0) from payments p where p.customer_id = cu.id and p.status = 'paid'),
      'next_charge', case when s.status = 'active' then next_week_charge(s.id) end,
      'credit', credit_json(cu.id),
      'guarantee_claims', (select count(*) from guarantee_claims g where g.customer_id = cu.id))
      order by s.founding_number nulls last, cu.created_at)
    from customers cu
    left join lateral (select * from subscriptions s where s.customer_id = cu.id
                       order by (s.status = 'active') desc, s.created_at desc limit 1) s on true
    left join plans pl on pl.slug = s.plan_slug), '[]');
end $$;

create or replace function admin_orders(p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'order_id', o.id, 'delivery_date', o.delivery_date, 'status', o.status,
      'name', cu.name, 'email', cu.email, 'phone', cu.phone, 'plan', pl.name,
      'meals', o.meals_total, 'subtotal_cents', o.subtotal_cents,
      'delivery_fee_cents', o.delivery_fee_cents, 'total_cents', o.total_cents,
      'picks_source', o.picks_source,
      'picks', (select string_agg(oi.quantity || ' x ' || d.name, '; ' order by slot_order(d.slot))
                from order_items oi join dishes d on d.id = oi.dish_id where oi.order_id = o.id),
      'address', concat_ws(', ', concat(case when o.address->>'unit' is not null then (o.address->>'unit') || '-' end, o.address->>'line1'), o.address->>'postal_code'),
      'delivery_notes', o.address->>'delivery_notes') order by cu.name)
    from orders o join customers cu on cu.id = o.customer_id
    join subscriptions s on s.id = o.subscription_id join plans pl on pl.slug = s.plan_slug
    where o.delivery_date = p_date and o.status <> 'cancelled'), '[]');
end $$;

create or replace function admin_pending_checkouts() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  perform expire_holds();
  return jsonb_build_object(
    'open', coalesce((select jsonb_agg(checkout_summary(c) || jsonb_build_object('id', c.id,
              'phone', c.contact->>'phone', 'created_at', c.created_at) order by c.created_at)
            from checkouts c where c.status = 'open'), '[]'),
    'needs_refund', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount_cents', p.amount_cents,
              'gateway', p.gateway, 'gateway_ref', p.gateway_ref, 'description', p.description,
              'email', c.email, 'name', c.contact->>'name', 'paid_at', p.paid_at) order by p.paid_at)
            from payments p left join checkouts c on c.id = p.checkout_id
            where p.status = 'needs_refund'), '[]'));
end $$;

-- Manual gateway: staff confirm that the money arrived. Only then does the spot count.
create or replace function admin_mark_paid(p_checkout uuid, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); c checkouts;
begin
  select * into c from checkouts where id = p_checkout;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return confirm_payment(c.token, 'manual', coalesce(nullif(btrim(p_ref), ''), 'manual-' || c.id),
                         c.total_cents, actor);
exception when unique_violation then   -- the same payment reference was already recorded for another order
  return jsonb_build_object('ok', false, 'error', 'duplicate_ref');
end $$;

create or replace function admin_mark_refunded(p_payment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff();
begin
  update payments set status = 'refunded' where id = p_payment and status = 'needs_refund';
  perform audit(actor, 'payment_refunded', 'payments', p_payment::text, null);
  return jsonb_build_object('ok', found);
end $$;

-- Records a regular weekly payment taken outside a card gateway and adds the next paid Tuesday.
create or replace function admin_add_paid_week(p_subscription uuid, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); s subscriptions; nxt jsonb; v_pay uuid; v_dates date[];
begin
  select * into s from subscriptions where id = p_subscription and status = 'active' for update;
  if s.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  nxt := next_week_charge(s.id);
  insert into payments(customer_id, subscription_id, amount_cents, status, gateway, gateway_ref,
                       description, weeks_covered, paid_at, recorded_by)
  values (s.customer_id, s.id, (nxt->>'total_cents')::int, 'paid', 'manual',
          coalesce(nullif(btrim(p_ref), ''), 'manual-' || gen_random_uuid()), 'Weekly payment', 1, app_now(), actor)
  returning id into v_pay;
  v_dates := add_paid_weeks(s.id, 1, v_pay);
  perform audit(actor, 'paid_week_added', 'subscriptions', s.id::text, nxt);
  return jsonb_build_object('ok', true, 'delivery_date', v_dates[1], 'charged', nxt);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'duplicate_ref');
end $$;

create or replace function admin_end_subscription(p_subscription uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); s subscriptions;
begin
  update subscriptions set status = 'ended', ended_at = app_now()
   where id = p_subscription and status = 'active' returning * into s;
  if s.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update customers set status = 'ended' where id = s.customer_id;
  perform audit(actor, 'subscription_ended', 'subscriptions', s.id::text, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_redeem_credit(p_customer uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff();
begin
  update credits set status = 'redeemed', redeemed_at = app_now(), redeemed_note = p_note
   where customer_id = p_customer and status = 'unlocked' and expires_at > app_now();
  if not found then return jsonb_build_object('ok', false, 'error', 'not_redeemable'); end if;
  perform audit(actor, 'credit_redeemed', 'credits', p_customer::text, jsonb_build_object('note', p_note));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- guarantee
create or replace function admin_claims() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'status', g.status,
      'customer', cu.name, 'email', cu.email, 'claim_date', g.claim_date, 'reason', g.reason,
      'dish', (select name from dishes d where d.id = g.dish_id),
      'delivery_date', (select delivery_date from orders o where o.id = g.order_id),
      'replacement_dish', (select name from dishes d where d.id = g.replacement_dish_id),
      'replacement_date', g.replacement_date, 'handled_by', g.handled_by, 'handled_at', g.handled_at)
      order by (g.status = 'requested') desc, g.created_at desc)
    from guarantee_claims g join customers cu on cu.id = g.customer_id), '[]');
end $$;

-- One click: honour the replacement. It defaults to the same dish on the next Tuesday.
create or replace function admin_resolve_claim(p_claim uuid, p_honour boolean,
    p_replacement_dish uuid default null, p_replacement_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); g guarantee_claims;
begin
  select * into g from guarantee_claims where id = p_claim for update;
  if g.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update guarantee_claims set
    status = case when p_honour then 'honoured' else 'declined' end,
    replacement_dish_id = case when p_honour then coalesce(p_replacement_dish, g.dish_id) end,
    replacement_date = case when p_honour then coalesce(p_replacement_date, next_delivery_date()) end,
    handled_by = actor, handled_at = app_now()
  where id = g.id;
  perform audit(actor, case when p_honour then 'claim_honoured' else 'claim_declined' end,
                'guarantee_claims', g.id::text, null);
  return jsonb_build_object('ok', true);
end $$;

-- Staff log a claim made by phone, text or email, already honoured.
create or replace function admin_log_claim(p_order uuid, p_dish uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); o orders;
begin
  select * into o from orders where id = p_order;
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into guarantee_claims(customer_id, order_id, dish_id, claim_date, reason, status,
      replacement_dish_id, replacement_date, handled_by, handled_at)
  values (o.customer_id, o.id, p_dish, local_today(), p_reason, 'honoured', p_dish,
          next_delivery_date(), actor, app_now());
  perform audit(actor, 'claim_logged', 'orders', o.id::text, null);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- waitlist
create or replace function admin_waitlist() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'position',
        case when w.status = 'waiting' then
          (select count(*) from waitlist x where x.status = 'waiting' and (x.created_at, x.id) <= (w.created_at, w.id)) end,
      'name', w.name, 'email', w.email, 'phone', w.phone, 'plan_interest', w.plan_interest,
      'reason', w.reason, 'status', w.status, 'created_at', w.created_at, 'notified_at', w.notified_at)
      order by (w.status = 'waiting') desc, w.created_at)
    from waitlist w), '[]');
end $$;

-- Spot-open notice to one person on the list. No discount, no added perks.
create or replace function admin_notify_waitlist(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); w waitlist;
begin
  update waitlist set status = 'notified', notified_at = app_now()
   where id = p_id and status = 'waiting' returning * into w;
  if w.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform enqueue_email(w.email, 'waitlist_spot_open', jsonb_build_object('name', w.name),
                        'wl:' || w.id || ':' || to_char(app_now(), 'YYYYMMDD'));
  perform audit(actor, 'waitlist_notified', 'waitlist', w.id::text, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_remove_waitlist(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  update waitlist set status = 'removed' where id = p_id;
  return jsonb_build_object('ok', found);
end $$;

-- ---------------------------------------------------------------- dashboard
create or replace function admin_dashboard() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  -- "This week" is the Tuesday being cooked for: the first delivery day on or after today.
  -- (next_delivery_date() moves on at the Friday close, which is right for customers, not for the kitchen.)
  d date := current_delivery_date();
  v_month date := date_trunc('month', current_delivery_date())::date;
  pay jsonb := cfg('payment');
begin
  perform require_staff();
  perform expire_holds();
  return jsonb_build_object(
    'founding', founding_status(),
    'next_delivery_date', d,
    'window', jsonb_build_object('opens_at', window_open_at(d), 'closes_at', window_close_at(d)),
    'week', jsonb_build_object(
      'orders', (select count(*) from orders where delivery_date = d and status <> 'cancelled'),
      'meals', (select coalesce(sum(meals_total), 0) from orders where delivery_date = d and status <> 'cancelled'),
      'revenue_cents', (select coalesce(sum(total_cents), 0) from orders where delivery_date = d and status <> 'cancelled'),
      'no_picks', (select count(*) from orders where delivery_date = d and status <> 'cancelled' and picks_confirmed_at is null)),
    'collected_cents', (select coalesce(sum(amount_cents), 0) from payments where status = 'paid'),
    'active_customers', (select count(*) from subscriptions where status = 'active'),
    'waitlist', (select count(*) from waitlist where status = 'waiting'),
    'open_claims', (select count(*) from guarantee_claims where status = 'requested'),
    'needs_refund', (select count(*) from payments where status = 'needs_refund'),
    'failed_emails', (select count(*) from email_outbox where status = 'failed'),
    -- Retention: of customers whose week N Tuesday has arrived, how many had a paid order that week.
    'retention', (select jsonb_agg(jsonb_build_object('week', n,
          'cohort', (select count(*) from subscriptions s where s.start_date + (n - 1) * 7 <= local_today()),
          'retained', (select count(*) from subscriptions s where s.start_date + (n - 1) * 7 <= local_today()
                       and exists (select 1 from orders o where o.subscription_id = s.id
                                   and o.delivery_date = s.start_date + (n - 1) * 7 and o.status <> 'cancelled')))
          order by n) from (values (5), (8), (12)) v(n)),
    'low_stock', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'portions', dish_allocated(x.id, d),
          'portion_cap', x.portion_cap))
        from dishes x where x.menu_month = v_month and x.portion_cap is not null
          and dish_allocated(x.id, d) >= x.portion_cap), '[]'),
    -- Founding members with one paid week left: billing after week four is Anthony's decision.
    'founding_ending', coalesce((select jsonb_agg(jsonb_build_object('name', cu.name, 'email', cu.email,
          'paid_through', q.paid_through) order by q.paid_through)
        from (select s.customer_id, max(o.delivery_date) paid_through from subscriptions s
              join orders o on o.subscription_id = s.id and o.status <> 'cancelled'
              where s.is_founding and s.status = 'active' group by s.customer_id) q
        join customers cu on cu.id = q.customer_id
        where q.paid_through <= local_today() + 7), '[]'),
    'launch_checklist', jsonb_build_array(
      jsonb_build_object('item', 'Payment gateway chosen', 'done', pay->>'gateway' <> 'not_configured'),
      jsonb_build_object('item', 'Menu published for ' || to_char(v_month, 'FMMonth YYYY'),
                         'done', exists (select 1 from menus where month = v_month and status = 'published')),
      jsonb_build_object('item', 'All three guides written',
                         'done', not exists (select 1 from guides where btrim(body) = '')),
      jsonb_build_object('item', 'Best-before days set on every dish (needed for labels)',
                         'done', exists (select 1 from dishes where menu_month = v_month)
                                 and not exists (select 1 from dishes where menu_month = v_month and best_before_days is null)),
      jsonb_build_object('item', 'Family Table booking link added (for the $250 credit)',
                         'done', coalesce(cfg('brand')->>'family_table_url', '') <> '')));
end $$;

create or replace function admin_outbox() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(to_jsonb(q)) from
    (select to_email, template, status, attempts, last_error, send_after, sent_at, created_at
     from email_outbox order by created_at desc limit 200) q), '[]');
end $$;

create or replace function admin_audit() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  return coalesce((select jsonb_agg(to_jsonb(q)) from
    (select actor, action, entity, entity_id, detail, created_at from audit_log order by id desc limit 200) q), '[]');
end $$;

-- Puts failed emails back in the queue (for example after the email provider was set up or fixed).
create or replace function admin_retry_failed_emails() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_staff();
  update email_outbox set status = 'pending', attempts = 0, send_after = app_now(), last_error = null
   where status = 'failed';
  get diagnostics n = row_count;
  perform audit(current_email(), 'retry_failed_emails', 'email_outbox', null, jsonb_build_object('count', n));
  return jsonb_build_object('ok', true, 'requeued', n);
end $$;

-- Announce a menu: dish names and descriptions go public before ordering opens.
-- Needs a name in all eight slots. Publishing (admin_publish_menu) still needs ingredients,
-- allergen declarations and eat-first guidance on every dish.
create or replace function admin_announce_menu(p_month date, p_announce boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); m menus; missing jsonb;
begin
  select * into m from menus where month = p_month;
  if m.month is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if m.status = 'published' then return jsonb_build_object('ok', false, 'error', 'already_published'); end if;
  if p_announce then
    select jsonb_agg(jsonb_build_object('slot', slot, 'missing', 'name') order by slot_order(slot))
      into missing from dishes where menu_month = p_month and name = '';
    if missing is not null then
      return jsonb_build_object('ok', false, 'error', 'incomplete', 'missing', missing);
    end if;
  end if;
  update menus set status = case when p_announce then 'announced' else 'draft' end where month = p_month;
  perform audit(actor, case when p_announce then 'menu_announced' else 'menu_unannounced' end, 'menus', p_month::text, null);
  return jsonb_build_object('ok', true);
end $$;
