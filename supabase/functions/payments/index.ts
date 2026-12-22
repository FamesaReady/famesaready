// payments: starts payment for an open checkout (step 3 of checkout).
// POST { token }  ->  { ok: true, mode: "manual", instructions } | { ok: true, mode: "redirect", url }
// Callable by visitors. The only input is the checkout token; every amount comes from the database.
//
// POST { action: "square_status" } with a signed-in staff session  ->  { ok: true, square: {...} }
// Tells Admin whether the Square account is connected. Staff only; never returns a secret.
import { corsHeaders, db, json, rpc } from "../_shared/db.ts";
import { createPayment, GatewayError } from "../_shared/gateways.ts";
import { squareStatus } from "../_shared/square.ts";

const squareEnv = () => ({
  accessToken: Deno.env.get("SQUARE_ACCESS_TOKEN"),
  locationId: Deno.env.get("SQUARE_LOCATION_ID"),
  environment: Deno.env.get("SQUARE_ENVIRONMENT"),
  version: Deno.env.get("SQUARE_VERSION"),
});

/** The address Square must be given for its webhook. It is also part of what Square signs. */
const squareWebhookUrl = () =>
  Deno.env.get("SQUARE_WEBHOOK_URL") || `${String(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/payment-webhook`;

/** True when the request carries the session of someone in the staff table. */
async function isStaff(req: Request): Promise<boolean> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!m) return false;
  const { data, error } = await db().auth.getUser(m[1]);
  const email = data?.user?.email;
  if (error || !email) return false;
  const { data: rows, error: e2 } = await db().from("staff").select("email").ilike("email", email.replace(/[%_\\]/g, "\\$&")).limit(1);
  return !e2 && Array.isArray(rows) && rows.length === 1;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const cors = corsHeaders();
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, cors);

  let token = "", action = "";
  try {
    const body = await req.json();
    token = String(body?.token ?? "");
    action = String(body?.action ?? "");
  } catch {
    return json({ ok: false, error: "invalid_request" }, 400, cors);
  }
  if (action === "square_status") {
    try {
      if (!(await isStaff(req))) return json({ ok: false, error: "not_authorized" }, 403, cors);
      const square = await squareStatus(squareEnv(), !!Deno.env.get("SQUARE_WEBHOOK_SIGNATURE_KEY"), squareWebhookUrl());
      return json({ ok: true, square }, 200, cors);
    } catch (e) {
      console.error("payments: square_status:", e);
      return json({ ok: false, error: "server_error" }, 500, cors);
    }
  }
  if (!UUID.test(token)) return json({ ok: false, error: "invalid_request" }, 400, cors);

  try {
    const found = await rpc("get_checkout", { p_token: token });
    if (!found?.ok) return json({ ok: false, error: "not_found" }, 404, cors);
    const checkout = found.checkout;
    if (checkout.status !== "open") {
      return json({ ok: false, error: "not_open", status: checkout.status }, 409, cors);
    }

    const { data: row, error } = await db().from("settings").select("value").eq("key", "payment").single();
    if (error) throw new Error(`settings: ${error.message}`);
    const payment = row?.value ?? {};
    const site = await rpc("get_site");
    const siteUrl = String(site?.brand?.site_url || Deno.env.get("SITE_URL") || req.headers.get("origin") || "");

    const sq = squareEnv();
    const result = await createPayment(checkout, site, payment, siteUrl, {
      stripeSecretKey: Deno.env.get("STRIPE_SECRET_KEY"),
      squareAccessToken: sq.accessToken, squareLocationId: sq.locationId,
      squareEnvironment: sq.environment, squareVersion: sq.version,
    });
    if (result.mode === "redirect") {
      // Remember the gateway's id on the checkout, so its payment can be matched to it later.
      const { gatewayRef, ...out } = result;
      if (gatewayRef) {
        await rpc("checkout_gateway_started", { p_token: token, p_gateway: String(payment.gateway), p_ref: gatewayRef })
          .catch((e) => console.error("payments: could not save the gateway reference:", e));
      }
      return json({ ok: true, ...out }, 200, cors);
    }
    return json({ ok: true, ...result }, 200, cors);
  } catch (e) {
    if (e instanceof GatewayError) {
      console.error("payments:", e.code, e.message);
      const status = e.code === "gateway_not_configured" || e.code === "gateway_not_ready" ? 503 : 502;
      return json({ ok: false, error: e.code }, status, cors);
    }
    console.error("payments:", e);
    return json({ ok: false, error: "server_error" }, 500, cors);
  }
});
