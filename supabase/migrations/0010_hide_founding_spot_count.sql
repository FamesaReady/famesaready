-- FAMESA Ready: the public no longer sees how many Founding 24 spots are left.
--
-- The limit itself is unchanged and still enforced: create_checkout() and confirm_payment() read
-- founding_status() on the server, so the offer closes when the last spot is paid for.
-- What changes is what visitors can read. get_site() used to return the live count
-- (founding.status.spots_left); it now says only whether the offer is open, why it closed, and
-- the deadline. The count stays in Admin (admin_dashboard), which is for signed-in staff only.

create or replace function get_site() returns jsonb
language plpgsql security definer set search_path = public as $$
declare f jsonb := cfg('founding'); fp plans; fs jsonb;
begin
  perform expire_holds();
  fs := founding_status();
  select * into fp from plans where slug = f->>'plan_slug';
  return jsonb_build_object(
    'brand', cfg('brand'),
    'delivery', cfg('delivery'),
    'schedule', cfg('schedule') - 'first_delivery_date',
    'eat_first', cfg('eat_first'),
    'allergens', cfg('allergens'),
    'guarantee', cfg('guarantee'),
    'founding', (f - 'cap') || jsonb_build_object(
        -- Listed field by field on purpose: anything added to founding_status() later stays private.
        'status', jsonb_build_object('open', fs->'open', 'reason', fs->'reason', 'deadline', fs->'deadline'),
        'upfront_cents', (f->>'commitment_weeks')::int * fp.meals_per_week * fp.price_per_meal_cents,
        'cap', (f->>'cap')::int),
    'plans', (select jsonb_agg(plan_json(p) order by p.sort) from plans p where p.active),
    'checkout_open', cfg('payment')->>'gateway' <> 'not_configured',
    'capacity_open', (fs->>'capacity_left')::int > 0,
    'menu_month', (select month from menus
                   where status = 'published' and month = date_trunc('month', next_delivery_date())::date));
end $$;

-- The full counts are for the server and for Admin only. This was already the case; stated here
-- so the rule sits next to the change that depends on it.
revoke execute on function founding_status() from public, anon, authenticated;
