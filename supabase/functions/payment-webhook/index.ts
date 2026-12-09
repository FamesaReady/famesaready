// payment-webhook: Stripe tells us here that money actually arrived.
// A browser redirect is never treated as proof of payment; this verified webhook is.
// Deploy with --no-verify-jwt (Stripe does not send a Supabase token; the signature is the check).
import { json, rpc } from "../_shared/db.ts";
import { handleStripeEvent } from "../_shared/stripe-events.ts";
import { verifyStripeSignature } from "../_shared/stripe-signature.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // The signature covers the exact bytes Stripe sent, so read the raw body before parsing.
  const raw = await req.text();
  const check = await verifyStripeSignature(raw, req.headers.get("stripe-signature"),
    Deno.env.get("STRIPE_WEBHOOK_SECRET"));
  if (!check.ok) {
    console.error("payment-webhook: rejected:", check.reason);
    return json({ error: "invalid_signature" }, 400);
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  try {
    const handled = await handleStripeEvent(event, rpc);
    return json(handled.body, handled.status);
  } catch (e) {
    // A database failure: answer 500 so Stripe retries. confirm_payment and record_renewal
    // are safe to run twice.
    console.error("payment-webhook:", event?.id, event?.type, e);
    return json({ error: "processing_failed" }, 500);
  }
});
