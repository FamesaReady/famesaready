-- Staff can remove test orders (decision of December 16, 2026).
-- admin_delete_customer: removes a customer and everything tied to them (subscription, orders, picks,
--   ratings, claims, credit, payments, checkouts), which frees a Founding 24 spot. Staff must type the
--   customer's email to confirm. Nothing is emailed. The deletion is written to the audit log.
-- admin_cancel_checkout: cancels a checkout that is still waiting for payment, freeing its hold.

create or replace function admin_delete_customer(p_customer uuid, p_confirm_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); cu customers; n_orders int; n_payments int;
begin
  select * into cu from customers where id = p_customer for update;
  if cu.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if lower(btrim(coalesce(p_confirm_email, ''))) <> cu.email then
    return jsonb_build_object('ok', false, 'error', 'confirm_mismatch');
  end if;
  select count(*) into n_orders from orders where customer_id = cu.id;
  select count(*) into n_payments from payments where customer_id = cu.id
     or checkout_id in (select id from checkouts where customer_id = cu.id or email = cu.email);
  delete from dish_ratings where customer_id = cu.id;
  delete from guarantee_claims where customer_id = cu.id;
  delete from orders where customer_id = cu.id;            -- order_items and ratings cascade
  delete from credits where customer_id = cu.id;
  delete from payments where customer_id = cu.id
     or subscription_id in (select id from subscriptions where customer_id = cu.id)
     or checkout_id in (select id from checkouts where customer_id = cu.id or email = cu.email);
  delete from checkouts where customer_id = cu.id or email = cu.email
     or subscription_id in (select id from subscriptions where customer_id = cu.id);
  delete from subscriptions where customer_id = cu.id;
  delete from customers where id = cu.id;
  perform audit(actor, 'customer_deleted', 'customers', cu.id::text,
    jsonb_build_object('email', cu.email, 'name', cu.name, 'orders', n_orders, 'payments', n_payments));
  return jsonb_build_object('ok', true, 'orders', n_orders, 'payments', n_payments);
end $$;

create or replace function admin_cancel_checkout(p_checkout uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); c checkouts;
begin
  update checkouts set status = 'cancelled' where id = p_checkout and status = 'open' returning * into c;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform audit(actor, 'checkout_cancelled', 'checkouts', c.id::text, jsonb_build_object('email', c.email));
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function admin_delete_customer(uuid, text), admin_cancel_checkout(uuid) from public, anon;
grant execute on function admin_delete_customer(uuid, text), admin_cancel_checkout(uuid) to authenticated, service_role;
