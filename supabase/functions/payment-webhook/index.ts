// payment-webhook: Stripe or Square tells us here that money actually arrived.
// A browser redirect is never treated as proof of payment; this verified webhook is.
// Deploy with --no-verify-jwt (neither sends a Supabase token; the signature is the check).
import { json, rpc } from "../_shared/db.ts";
import { handleStripeEvent } from "../_shared/stripe-events.ts";
import { verifyStripeSignature } from "../_shared/stripe-signature.ts";
import { handleSquareEvent, verifySquareSignature } from "../_shared/square.ts";

/** The address saved in Square for this webhook. Square signs it together with the body. */
const squareWebhookUrl = () =>
  Deno.env.get("SQUARE_WEBHOOK_URL") || `${String(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/payment-webhook`;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // The signature covers the exact bytes that were sent, so read the raw body before parsing.
  const raw = await req.text();

  const squareSignature = req.headers.get("x-square-hmacsha256-signature");
  if (squareSignature !== null) {
    const ok = await verifySquareSignature(raw, squareSignature, Deno.env.get("SQUARE_WEBHOOK_SIGNATURE_KEY"), squareWebhookUrl());
    if (!ok.ok) {
      console.error("payment-webhook: square rejected:", ok.reason);
      return json({ error: "invalid_signature" }, 400);
    }
    let sqEvent;
    try { sqEvent = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
    try {
      const handled = await handleSquareEvent(sqEvent, rpc);
      return json(handled.body, handled.status);
    } catch (e) {
      // A database failure: answer 500 so Square retries. confirm_payment is safe to run twice.
      console.error("payment-webhook: square:", sqEvent?.event_id, sqEvent?.type, e);
      return json({ error: "processing_failed" }, 500);
    }
  }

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
