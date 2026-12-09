// Turns a verified Stripe event into database calls. Dependency-free (the database call is
// passed in) so the routing can be tested offline.
import type { Json } from "./format.ts";

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<Json | null | void>;
export interface Handled { status: number; body: Json }

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : (v && typeof v === "object" && typeof (v as Json).id === "string") ? (v as Json).id : null;

/** Newer Stripe API versions moved the subscription id under invoice.parent. Read both. */
export function invoiceSubscriptionId(invoice: Json): string | null {
  return idOf(invoice?.subscription) ??
    idOf(invoice?.parent?.subscription_details?.subscription) ??
    idOf(invoice?.subscription_details?.subscription) ??
    idOf(invoice?.lines?.data?.[0]?.parent?.subscription_item_details?.subscription) ??
    idOf(invoice?.lines?.data?.[0]?.subscription);
}

export async function handleStripeEvent(event: Json, rpc: Rpc): Promise<Handled> {
  const type = String(event?.type ?? "");
  const obj: Json = event?.data?.object ?? {};

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    // A completed session is not proof of money for delayed payment methods: wait for "paid".
    if (obj.payment_status !== "paid") {
      return { status: 200, body: { received: true, ignored: "session not paid yet" } };
    }
    const token = obj.client_reference_id ?? obj.metadata?.token;
    if (!token) return { status: 200, body: { received: true, ignored: "no checkout token on session" } };
    const result = await rpc("confirm_payment", {
      p_token: token,
      p_gateway: "stripe",
      p_ref: idOf(obj.payment_intent) ?? obj.id,
      p_amount_cents: obj.amount_total,
      p_gateway_customer: idOf(obj.customer),
      p_gateway_subscription: idOf(obj.subscription),
    });
    // ok:false here (overflow, duplicate, amount_mismatch, not_found) is a recorded outcome that
    // staff resolve in admin. Retrying the webhook would not change it, so acknowledge it.
    return { status: 200, body: { received: true, type, result: { ok: result?.ok ?? null, error: result?.error ?? null, already: result?.already ?? false } } };
  }

  if (type === "invoice.paid" || type === "invoice.payment_succeeded") {
    // The first invoice of a subscription is confirmed through the checkout session above.
    if (obj.billing_reason !== "subscription_cycle") {
      return { status: 200, body: { received: true, ignored: `invoice billing_reason ${obj.billing_reason ?? "none"}` } };
    }
    const sub = invoiceSubscriptionId(obj);
    if (!sub) return { status: 200, body: { received: true, ignored: "invoice has no subscription" } };
    const result = await rpc("record_renewal", {
      p_gateway: "stripe", p_subscription_ref: sub, p_ref: obj.id, p_amount_cents: obj.amount_paid,
    });
    return { status: 200, body: { received: true, type, result: result ?? null } };
  }

  if (type === "invoice.payment_failed") {
    const sub = invoiceSubscriptionId(obj);
    if (!sub) return { status: 200, body: { received: true, ignored: "invoice has no subscription" } };
    await rpc("record_failed_payment", {
      p_gateway: "stripe", p_subscription_ref: sub, p_ref: obj.id, p_amount_cents: obj.amount_due,
    });
    return { status: 200, body: { received: true, type } };
  }

  return { status: 200, body: { received: true, ignored: type || "unknown event" } };
}
