// Square: hosted card checkout (a payment link), the webhook signature check, what each
// webhook event does in the database, and a connection check for Admin.
// Dependency-free (fetch and the database call are passed in) so it can be tested offline.
//
// The owner's Square account takes other payments too (in person, invoices). Every one of them
// arrives at the webhook. Only a payment that carries a website checkout is recorded here;
// the rest are acknowledged and ignored.
import { type Json, money } from "./format.ts";
import { timingSafeEqual } from "./stripe-signature.ts";

export interface SquareEnv {
  accessToken?: string | null;
  locationId?: string | null;    // optional: the account's main location is used when unset
  environment?: string | null;   // "production" (default) or "sandbox"
  version?: string | null;       // optional Square-Version header; unset uses the application's own version
  fetch?: typeof fetch;
}

export class SquareError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const encoder = new TextEncoder();
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NOTE_PREFIX = "FAMESA Ready order ";
const NOTE_RE = new RegExp("^" + NOTE_PREFIX + "(" + UUID + ")$", "i");

export function squareBase(environment?: string | null): string {
  return String(environment ?? "").trim().toLowerCase() === "sandbox"
    ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";
}

/** The note Square stores on the payment. It is how a payment finds its website checkout. */
export function squareNote(token: string): string { return NOTE_PREFIX + token; }
export function tokenFromSquareNote(note: unknown): string | null {
  const m = NOTE_RE.exec(String(note ?? "").trim());
  return m ? m[1].toLowerCase() : null;
}

interface CallResult { ok: boolean; status: number; data: Json }

async function call(env: SquareEnv, method: string, path: string, body?: Json): Promise<CallResult> {
  if (!env.accessToken) throw new SquareError("gateway_not_ready", "SQUARE_ACCESS_TOKEN is not set");
  const headers: Record<string, string> = { "Authorization": `Bearer ${env.accessToken}`, "Content-Type": "application/json" };
  if (env.version) headers["Square-Version"] = env.version;
  const res = await (env.fetch ?? fetch)(squareBase(env.environment) + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const errorText = (r: CallResult): string => {
  const e = r.data?.errors?.[0];
  return e ? `${e.code ?? "ERROR"}: ${e.detail ?? e.category ?? ""}`.trim() : `HTTP ${r.status}`;
};

/** The Square location that takes the money. `SQUARE_LOCATION_ID` when set, else the account's main location. */
export async function squareLocation(env: SquareEnv): Promise<Json> {
  const id = String(env.locationId ?? "").trim() || "main";
  const r = await call(env, "GET", `/v2/locations/${encodeURIComponent(id)}`);
  if (!r.ok || !r.data?.location?.id) throw new SquareError("gateway_error", `Square location: ${errorText(r)}`);
  return r.data.location;
}

async function shortHash(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The body of the payment link request, without the idempotency key. Exported so tests can check the amount. */
export function squarePaymentLinkBody(checkout: Json, site: Json, siteUrl: string, locationId: string): Json {
  const plan: Json = checkout.plan ?? {};
  const token = String(checkout.token);
  const brand = String(site?.brand?.name || "FAMESA Ready");
  const base = siteUrl.replace(/\/+$/, "");
  const fee = Number(checkout.delivery_fee_cents) || 0;
  const name = checkout.is_founding
    ? `${brand} ${String(site?.founding?.name || "Founding 24")}: ${plan.name}, ${checkout.weeks} weeks upfront`
    : `${brand} ${plan.name}: ${plan.meals_per_week} meals, first week` + (fee > 0 ? ` (includes ${money(fee)} delivery)` : "");
  const options: Json = {
    redirect_url: `${base}/checkout.html?token=${encodeURIComponent(token)}&paid=1`,
    ask_for_shipping_address: false,
    allow_tipping: false,
  };
  const support = String(site?.brand?.support_email ?? "").trim();
  if (support) options.merchant_support_email = support;
  return {
    quick_pay: { name: name.slice(0, 255), price_money: { amount: Number(checkout.total_cents), currency: "CAD" }, location_id: locationId },
    checkout_options: options,
    pre_populated_data: { buyer_email: String(checkout.email) },
    payment_note: squareNote(token),
  };
}

export interface SquareLink { url: string; orderId: string | null; linkId: string | null }

/** Creates the hosted payment page for one checkout. One payment, for exactly the checkout's total. */
export async function createSquarePaymentLink(checkout: Json, site: Json, siteUrl: string, env: SquareEnv): Promise<SquareLink> {
  if (!env.accessToken) throw new SquareError("gateway_not_ready", "SQUARE_ACCESS_TOKEN is not set");
  if (!siteUrl) throw new SquareError("gateway_not_ready", "site URL is not set (brand.site_url or SITE_URL)");
  const subtotal = Number(checkout.subtotal_cents), fee = Number(checkout.delivery_fee_cents), total = Number(checkout.total_cents);
  if (!Number.isInteger(total) || total <= 0 || subtotal + fee !== total) {
    throw new SquareError("invalid_checkout", "checkout totals do not add up");
  }
  let locationId = String(env.locationId ?? "").trim();
  if (!locationId) {
    const loc = await squareLocation(env);
    if (loc.currency && loc.currency !== "CAD") {
      throw new SquareError("gateway_not_ready", `the Square location charges in ${loc.currency}, not CAD`);
    }
    locationId = String(loc.id);
  }
  const body = squarePaymentLinkBody(checkout, site, siteUrl, locationId);
  // The same checkout asked for twice (a double click, a return visit) gets the same link back.
  // If anything in the request changed, the key changes too, so Square does not refuse it.
  body.idempotency_key = `famesa-${checkout.token}-${await shortHash(JSON.stringify(body))}`;
  const r = await call(env, "POST", "/v2/online-checkout/payment-links", body);
  const link = r.data?.payment_link;
  if (!r.ok || !link?.url) throw new SquareError("gateway_error", `Square: ${errorText(r)}`);
  return { url: String(link.url), orderId: link.order_id ? String(link.order_id) : null, linkId: link.id ? String(link.id) : null };
}

// ---------------------------------------------------------------- webhook signature
// Square signs: HMAC-SHA256(signature key, notification URL + raw body), base64, in the
// x-square-hmacsha256-signature header. The URL must be exactly the one saved in Square.

export async function signSquarePayload(rawBody: string, signatureKey: string, notificationUrl: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(signatureKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(notificationUrl + rawBody)));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin);
}

export interface SignatureResult { ok: boolean; reason?: string }

export async function verifySquareSignature(
  rawBody: string, header: string | null | undefined, signatureKey: string | null | undefined,
  notificationUrl: string | null | undefined,
): Promise<SignatureResult> {
  if (!signatureKey) return { ok: false, reason: "webhook signature key not configured" };
  if (!notificationUrl) return { ok: false, reason: "webhook URL not configured" };
  if (!header) return { ok: false, reason: "missing signature header" };
  const expected = await signSquarePayload(rawBody, signatureKey, notificationUrl);
  return timingSafeEqual(header.trim(), expected) ? { ok: true } : { ok: false, reason: "signature mismatch" };
}

// ---------------------------------------------------------------- webhook events
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<Json | null | void>;
export interface Handled { status: number; body: Json }

export async function handleSquareEvent(event: Json, rpc: Rpc): Promise<Handled> {
  const type = String(event?.type ?? "");
  if (type !== "payment.updated" && type !== "payment.created") {
    return { status: 200, body: { received: true, ignored: type || "unknown event" } };
  }
  const pay: Json = event?.data?.object?.payment ?? {};
  // Only a completed payment is money. Approved, pending, cancelled and failed are not.
  if (pay.status !== "COMPLETED") {
    return { status: 200, body: { received: true, ignored: `payment status ${pay.status ?? "none"}` } };
  }
  if (!pay.id) return { status: 200, body: { received: true, ignored: "payment has no id" } };
  // Find the website checkout: by the note we put on the payment, else by the Square order
  // saved when the payment page was made. A payment with neither is not from the website.
  let token = tokenFromSquareNote(pay.note);
  if (!token && pay.order_id) {
    const found = await rpc("checkout_token_for_gateway_ref", { p_gateway: "square", p_ref: String(pay.order_id) });
    if (typeof found === "string" && found) token = found;
  }
  if (!token) return { status: 200, body: { received: true, ignored: "not a website checkout" } };
  const amount: Json = pay.amount_money ?? {};   // excludes any tip
  if (amount.currency !== "CAD" || !Number.isInteger(amount.amount)) {
    console.error("square: payment", pay.id, "has an unexpected amount", JSON.stringify(amount));
    return { status: 200, body: { received: true, ignored: "payment is not a whole CAD amount" } };
  }
  const result = await rpc("confirm_payment", {
    p_token: token,
    p_gateway: "square",
    p_ref: String(pay.id),
    p_amount_cents: amount.amount,
    p_gateway_customer: typeof pay.customer_id === "string" ? pay.customer_id : null,
    p_gateway_subscription: null,
  });
  // ok:false here (overflow, duplicate, amount_mismatch, not_found) is a recorded outcome that
  // staff resolve in admin. Retrying the webhook would not change it, so acknowledge it.
  return { status: 200, body: { received: true, type, result: { ok: result?.ok ?? null, error: result?.error ?? null, already: result?.already ?? false } } };
}

// ---------------------------------------------------------------- connection check (Admin)
/** What Admin shows under "Check Square connection". Never includes a secret. */
export async function squareStatus(env: SquareEnv, webhookKeySet: boolean, webhookUrl: string): Promise<Json> {
  const out: Json = {
    environment: squareBase(env.environment).includes("sandbox") ? "sandbox" : "production",
    access_token_set: !!env.accessToken,
    location_id_set: !!String(env.locationId ?? "").trim(),
    webhook_key_set: webhookKeySet,
    webhook_url: webhookUrl,
    location: null,
    problems: [] as string[],
  };
  if (!env.accessToken) out.problems.push("The Square access token (SQUARE_ACCESS_TOKEN) is not saved yet.");
  if (!webhookKeySet) out.problems.push("The Square webhook signature key (SQUARE_WEBHOOK_SIGNATURE_KEY) is not saved yet. Without it, paid orders are not confirmed.");
  if (env.accessToken) {
    try {
      const loc = await squareLocation(env);
      const cards = Array.isArray(loc.capabilities) && loc.capabilities.includes("CREDIT_CARD_PROCESSING");
      out.location = {
        id: loc.id, name: loc.name ?? null, business_name: loc.business_name ?? null,
        currency: loc.currency ?? null, country: loc.country ?? null, status: loc.status ?? null, card_processing: cards,
      };
      if (loc.currency && loc.currency !== "CAD") out.problems.push(`This Square location charges in ${loc.currency}. The site charges in CAD.`);
      if (loc.status && loc.status !== "ACTIVE") out.problems.push("This Square location is not active.");
      if (!cards) out.problems.push("Card payments are not switched on for this Square location yet.");
    } catch (e) {
      out.problems.push("Square did not accept the access token or location: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  out.ready = out.problems.length === 0;
  return out;
}
