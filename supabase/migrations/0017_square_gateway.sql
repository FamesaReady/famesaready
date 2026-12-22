-- Square as a payment gateway (card payments on Square's hosted page).
--
-- 1. When the payment page is made, the server keeps Square's order id on the open checkout.
--    A payment that arrives without the website's note can still be matched to its checkout.
-- 2. With Square, as with Stripe, the hold on a spot lasts at least 40 minutes, because the
--    hosted payment page stays open longer than the usual hold.
--
-- Both new functions are for the server only. Visitors and signed-in customers cannot call them.

create or replace function checkout_gateway_started(p_token uuid, p_gateway text, p_ref text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if coalesce(btrim(p_ref), '') = '' then return false; end if;
  update checkouts set gateway_ref = btrim(p_ref)
   where token = p_token and status = 'open' and gateway = p_gateway;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function checkout_token_for_gateway_ref(p_gateway text, p_ref text) returns uuid
language sql stable security definer set search_path = public as $$
  select token from checkouts
   where gateway = p_gateway and gateway_ref = p_ref and coalesce(btrim(p_ref), '') <> ''
   order by created_at desc limit 1
$$;

revoke execute on function checkout_gateway_started(uuid, text, text) from public, anon, authenticated;
revoke execute on function checkout_token_for_gateway_ref(text, text) from public, anon, authenticated;
grant execute on function checkout_gateway_started(uuid, text, text) to service_role;
grant execute on function checkout_token_for_gateway_ref(text, text) to service_role;

-- create_checkout, unchanged except for the hold on a spot when the gateway is Square.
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
                 -- A hosted card page (Stripe, Square) stays open for 30 minutes or more, so the
                 -- hold must outlast it.
                 when pay->>'gateway' in ('stripe', 'square')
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
