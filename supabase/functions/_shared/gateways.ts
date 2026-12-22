// Payment gateway adapters. The checkout flow calls createPayment() and nothing else,
// so a gateway can be swapped (Admin > Settings > payment.gateway) without touching the flow.
//
// Amounts always come from the checkout summary the database computed. Nothing here
// reads a price, quantity or discount from the browser.
import { type Json, money } from "./format.ts";
import { createSquarePaymentLink, SquareError } from "./square.ts";

export type PaymentResult =
  | { mode: "manual"; instructions: string }
  // gatewayRef: the gateway's own id for what was started (Square's order id). Kept on the
  // checkout by the server; never sent to the browser.
  | { mode: "redirect"; url: string; gatewayRef?: string | null };

export interface GatewayEnv {
  stripeSecretKey?: string | null;
  squareAccessToken?: string | null;
  squareLocationId?: string | null;
  squareEnvironment?: string | null;   // "production" (default) or "sandbox"
  squareVersion?: string | null;
  fetch?: typeof fetch;
  now?: () => number;   // milliseconds; injectable for tests
}

export class GatewayError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

type Adapter = (checkout: Json, site: Json, payment: Json, siteUrl: string, env: GatewayEnv) => Promise<PaymentResult>;

// ---------------------------------------------------------------- manual
// Money arrives outside the site (for example e-Transfer). Staff confirm it in admin,
// and only then does the spot count.
const manual: Adapter = (_checkout, _site, payment) =>
  Promise.resolve({ mode: "manual", instructions: String(payment?.manual_instructions ?? "") });

// ---------------------------------------------------------------- stripe
const STRIPE_MIN_SESSION_SECONDS = 31 * 60;   // Stripe requires at least 30 minutes
const BUCKET_SECONDS = 5 * 60;

/** Form fields for a Stripe Checkout Session. Exported so tests can check the amounts. */
export function stripeSessionParams(checkout: Json, site: Json, siteUrl: string, expiresAt: number): URLSearchParams {
  const plan: Json = checkout.plan ?? {};
  const token = String(checkout.token);
  const brand = String(site?.brand?.name || "FAMESA Ready");
  const p = new URLSearchParams();
  const base = siteUrl.replace(/\/+$/, "");
  p.set("success_url", `${base}/checkout.html?token=${encodeURIComponent(token)}&paid=1`);
  p.set("cancel_url", `${base}/checkout.html?token=${encodeURIComponent(token)}`);
  p.set("client_reference_id", token);
  p.set("metadata[token]", token);
  p.set("customer_email", String(checkout.email));
  p.set("expires_at", String(expiresAt));
  p.set("locale", "en");

  if (checkout.is_founding) {
    // Founding offer: one upfront payment for the whole commitment. The card is saved so
    // later weekly charges are possible once the billing decision is made.
    const offer = String(site?.founding?.name || "Founding 24");
    p.set("mode", "payment");
    p.set("customer_creation", "always");
    p.set("payment_intent_data[setup_future_usage]", "off_session");
    p.set("payment_intent_data[metadata][token]", token);
    p.set("line_items[0][quantity]", "1");
    p.set("line_items[0][price_data][currency]", "cad");
    p.set("line_items[0][price_data][unit_amount]", String(Number(checkout.total_cents)));
    p.set("line_items[0][price_data][product_data][name]",
      `${brand} ${offer}: ${plan.name}, ${checkout.weeks} weeks upfront`);
  } else {
    // Regular plan: a weekly subscription. The first charge is this checkout's total.
    p.set("mode", "subscription");
    p.set("subscription_data[metadata][token]", token);
    p.set("line_items[0][quantity]", "1");
    p.set("line_items[0][price_data][currency]", "cad");
    p.set("line_items[0][price_data][unit_amount]", String(Number(checkout.subtotal_cents)));
    p.set("line_items[0][price_data][recurring][interval]", "week");
    p.set("line_items[0][price_data][product_data][name]",
      `${brand} ${plan.name}: ${plan.meals_per_week} meals a week`);
    if (Number(checkout.delivery_fee_cents) > 0) {
      p.set("line_items[1][quantity]", "1");
      p.set("line_items[1][price_data][currency]", "cad");
      p.set("line_items[1][price_data][unit_amount]", String(Number(checkout.delivery_fee_cents)));
      p.set("line_items[1][price_data][recurring][interval]", "week");
      p.set("line_items[1][price_data][product_data][name]",
        `Delivery (${money(checkout.delivery_fee_cents)} per delivery)`);
    }
  }
  return p;
}

const stripe: Adapter = async (checkout, site, _payment, siteUrl, env) => {
  const key = env.stripeSecretKey;
  if (!key) throw new GatewayError("gateway_not_ready", "STRIPE_SECRET_KEY is not set");
  if (!siteUrl) throw new GatewayError("gateway_not_ready", "site URL is not set (brand.site_url or SITE_URL)");
  const subtotal = Number(checkout.subtotal_cents), fee = Number(checkout.delivery_fee_cents), total = Number(checkout.total_cents);
  if (!Number.isInteger(total) || total <= 0 || subtotal + fee !== total) {
    throw new GatewayError("invalid_checkout", "checkout totals do not add up");
  }
  // The session expires soon after the hold on the spot. Rounding to a 5-minute bucket means
  // a double click reuses the same session (same idempotency key) instead of opening two.
  const nowSec = Math.floor((env.now ? env.now() : Date.now()) / 1000);
  const expiresAt = Math.ceil((nowSec + STRIPE_MIN_SESSION_SECONDS) / BUCKET_SECONDS) * BUCKET_SECONDS;
  const body = stripeSessionParams(checkout, site, siteUrl, expiresAt);
  const res = await (env.fetch ?? fetch)("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": `famesa-checkout-${checkout.token}-${expiresAt}`,
    },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) {
    throw new GatewayError("gateway_error", `Stripe: ${data?.error?.message ?? `HTTP ${res.status}`}`);
  }
  return { mode: "redirect", url: String(data.url) };
};

// ---------------------------------------------------------------- square
// One card payment on Square's hosted page, for exactly the checkout's total: the whole
// commitment for the Founding offer, the first week for a regular plan. Square does not
// charge the following weeks by itself; staff record those in Admin.
const square: Adapter = async (checkout, site, _payment, siteUrl, env) => {
  try {
    const link = await createSquarePaymentLink(checkout, site, siteUrl, {
      accessToken: env.squareAccessToken, locationId: env.squareLocationId,
      environment: env.squareEnvironment, version: env.squareVersion, fetch: env.fetch,
    });
    return { mode: "redirect", url: link.url, gatewayRef: link.orderId };
  } catch (e) {
    if (e instanceof SquareError) throw new GatewayError(e.code, e.message);
    throw e;
  }
};

// ---------------------------------------------------------------- registry
const ADAPTERS: Record<string, Adapter> = { manual, stripe, square };

export function gatewayNames(): string[] { return Object.keys(ADAPTERS); }

/**
 * Starts payment for an open checkout.
 * @param checkout  the summary returned by get_checkout() (server-computed totals)
 * @param site      get_site()
 * @param payment   the settings row "payment"
 */
export function createPayment(checkout: Json, site: Json, payment: Json, siteUrl = "", env: GatewayEnv = {}): Promise<PaymentResult> {
  const name = String(payment?.gateway ?? "not_configured");
  const adapter = Object.hasOwn(ADAPTERS, name) ? ADAPTERS[name] : null;
  if (!adapter) {
    return Promise.reject(new GatewayError("gateway_not_configured",
      name === "not_configured" ? "no payment gateway has been chosen" : `unknown payment gateway: ${name}`));
  }
  return adapter(checkout, site, payment, siteUrl, env);
}
