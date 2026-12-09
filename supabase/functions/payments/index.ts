// payments: starts payment for an open checkout (step 3 of checkout).
// POST { token }  ->  { ok: true, mode: "manual", instructions } | { ok: true, mode: "redirect", url }
// Callable by visitors. The only input is the checkout token; every amount comes from the database.
import { corsHeaders, db, json, rpc } from "../_shared/db.ts";
import { createPayment, GatewayError } from "../_shared/gateways.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const cors = corsHeaders();
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, cors);

  let token = "";
  try {
    const body = await req.json();
    token = String(body?.token ?? "");
  } catch {
    return json({ ok: false, error: "invalid_request" }, 400, cors);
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

    const result = await createPayment(checkout, site, payment, siteUrl, {
      stripeSecretKey: Deno.env.get("STRIPE_SECRET_KEY"),
    });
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
