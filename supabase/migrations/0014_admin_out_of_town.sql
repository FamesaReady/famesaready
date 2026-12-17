-- Delivery area widened to all of Manitoba (decision of December 16, 2026). Winnipeg codes (R2, R3)
-- are accepted as they are; every other Manitoba code ("nearby_prefixes": R) is accepted too and
-- marked "Out of town" in the delivery notes, with the town if the customer gives one.
update settings set value = value || '{"nearby_prefixes": ["R"]}'::jsonb where key = 'delivery';

-- Payments page: show each waiting checkout's postal code and delivery notes, so staff can see an
-- out-of-town order before confirming payment.
create or replace function admin_pending_checkouts() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform require_staff();
  perform expire_holds();
  return jsonb_build_object(
    'open', coalesce((select jsonb_agg(checkout_summary(c) || jsonb_build_object('id', c.id,
              'phone', c.contact->>'phone', 'created_at', c.created_at,
              'postal_code', c.contact->>'postal_code', 'delivery_notes', c.contact->>'delivery_notes') order by c.created_at)
            from checkouts c where c.status = 'open'), '[]'),
    'needs_refund', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount_cents', p.amount_cents,
              'gateway', p.gateway, 'gateway_ref', p.gateway_ref, 'description', p.description,
              'email', c.email, 'name', c.contact->>'name', 'paid_at', p.paid_at) order by p.paid_at)
            from payments p left join checkouts c on c.id = p.checkout_id
            where p.status = 'needs_refund'), '[]'));
end $$;
