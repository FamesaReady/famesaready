import { assert, assertEquals, assertRejects } from "./assert.ts";
import { createPayment, stripeSessionParams } from "../_shared/gateways.ts";
import { handleStripeEvent, invoiceSubscriptionId } from "../_shared/stripe-events.ts";
import { signStripePayload, timingSafeEqual, verifyStripeSignature } from "../_shared/stripe-signature.ts";
import { sendEmail } from "../_shared/mailer.ts";
import fixtures from "./fixtures.json" with { type: "json" };

// deno-lint-ignore no-explicit-any
type Any = any;
const site = fixtures.site as Any;
const founding = fixtures.checkouts["weekly-ready"] as Any;
const essential = fixtures.checkouts["essential"] as Any;
const lifestyle = fixtures.checkouts["lifestyle"] as Any;
const SECRET = "whsec_test_only";
const NOW = 1_800_000_000;

// ---------------------------------------------------------------- signature
Deno.test("Stripe signature: a correctly signed raw body is accepted", async () => {
  const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const header = await signStripePayload(body, SECRET, NOW);
  assertEquals(await verifyStripeSignature(body, header, SECRET, 300, NOW + 10), { ok: true });
  // Extra signatures in the header (secret rotation) are fine as long as one matches.
  assertEquals((await verifyStripeSignature(body, `${header},v1=${"0".repeat(64)},v0=abc`, SECRET, 300, NOW)).ok, true);
});

Deno.test("Stripe signature: tampered body, wrong secret, stale or missing header are rejected", async () => {
  const body = JSON.stringify({ id: "evt_1", amount_total: 64000 });
  const header = await signStripePayload(body, SECRET, NOW);
  assertEquals((await verifyStripeSignature(body.replace("64000", "100"), header, SECRET, 300, NOW)).reason, "signature mismatch");
  assertEquals((await verifyStripeSignature(body + " ", header, SECRET, 300, NOW)).reason, "signature mismatch");
  assertEquals((await verifyStripeSignature(body, header, "whsec_other", 300, NOW)).reason, "signature mismatch");
  assertEquals((await verifyStripeSignature(body, header, SECRET, 300, NOW + 301)).reason, "timestamp outside tolerance");
  assertEquals((await verifyStripeSignature(body, header, SECRET, 300, NOW - 301)).reason, "timestamp outside tolerance");
  assertEquals((await verifyStripeSignature(body, header.replace(`t=${NOW}`, `t=${NOW + 5}`), SECRET, 300, NOW)).reason, "signature mismatch");
  assertEquals((await verifyStripeSignature(body, null, SECRET)).ok, false);
  assertEquals((await verifyStripeSignature(body, "nonsense", SECRET)).reason, "malformed signature header");
  assertEquals((await verifyStripeSignature(body, header, "")).reason, "webhook secret not configured");
  assert(timingSafeEqual("abc", "abc") && !timingSafeEqual("abc", "abd") && !timingSafeEqual("abc", "abcd"));
});

// ---------------------------------------------------------------- gateway adapters
Deno.test("manual gateway returns the admin's instructions; an unset gateway is an error", async () => {
  assertEquals(await createPayment(founding, site, { gateway: "manual", manual_instructions: "Send an e-Transfer." }),
    { mode: "manual", instructions: "Send an e-Transfer." });
  await assertRejects(() => createPayment(founding, site, { gateway: "not_configured" }), /no payment gateway has been chosen/);
  await assertRejects(() => createPayment(founding, site, { gateway: "paypal" }), /unknown payment gateway/);
  await assertRejects(() => createPayment(founding, site, { gateway: "toString" }), /unknown payment gateway/);
  await assertRejects(() => createPayment(founding, site, { gateway: "stripe" }, "https://x.test", {}), /STRIPE_SECRET_KEY/);
});

Deno.test("Stripe session: Founding 24 is one $640 CAD payment with the card saved", () => {
  const p = stripeSessionParams(founding, site, "https://ready.example.test/", 1_800_001_800);
  assertEquals(p.get("mode"), "payment");
  assertEquals(p.get("line_items[0][price_data][unit_amount]"), "64000");
  assertEquals(p.get("line_items[0][price_data][currency]"), "cad");
  assertEquals(p.get("line_items[0][quantity]"), "1");
  assertEquals(p.get("line_items[1][price_data][unit_amount]"), null);
  assertEquals(p.get("payment_intent_data[setup_future_usage]"), "off_session");
  assertEquals(p.get("client_reference_id"), founding.token);
  assertEquals(p.get("metadata[token]"), founding.token);
  assertEquals(p.get("customer_email"), "jordan@example.com");
  assertEquals(p.get("success_url"), `https://ready.example.test/checkout.html?token=${founding.token}&paid=1`);
  assertEquals(p.get("cancel_url"), `https://ready.example.test/checkout.html?token=${founding.token}`);
  assertEquals(p.get("line_items[0][price_data][recurring][interval]"), null);
});

Deno.test("Stripe session: regular plans are weekly subscriptions; delivery is its own line only when charged", () => {
  const e = stripeSessionParams(essential, site, "https://ready.example.test", 1);
  assertEquals(e.get("mode"), "subscription");
  assertEquals(e.get("line_items[0][price_data][unit_amount]"), "13200");
  assertEquals(e.get("line_items[0][price_data][recurring][interval]"), "week");
  assertEquals(e.get("line_items[1][price_data][unit_amount]"), "800");
  assertEquals(e.get("line_items[1][price_data][recurring][interval]"), "week");
  assertEquals(e.get("payment_intent_data[setup_future_usage]"), null);
  const l = stripeSessionParams(lifestyle, site, "https://ready.example.test", 1);
  assertEquals(l.get("line_items[0][price_data][unit_amount]"), "21600");
  assertEquals(l.get("line_items[1][price_data][unit_amount]"), null, "Lifestyle has free delivery");
});

Deno.test("Stripe adapter: posts to Stripe with the database totals and returns the redirect", async () => {
  const calls: { url: string; init: Any }[] = [];
  const fakeFetch = ((url: string, init: Any) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.test/c/cs_test_1" }), { status: 200 }));
  }) as unknown as typeof fetch;
  const env = { stripeSecretKey: "sk_test_x", fetch: fakeFetch, now: () => NOW * 1000 };
  const out = await createPayment(founding, site, { gateway: "stripe" }, "https://ready.example.test", env);
  assertEquals(out, { mode: "redirect", url: "https://checkout.stripe.test/c/cs_test_1" });
  assertEquals(calls[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assertEquals(calls[0].init.headers.Authorization, "Bearer sk_test_x");
  const sent = calls[0].init.body as URLSearchParams;
  assertEquals(sent.get("line_items[0][price_data][unit_amount]"), "64000");
  const exp = Number(sent.get("expires_at"));
  assert(exp - NOW >= 30 * 60 && exp - NOW <= 36 * 60, "session expires 30 to 36 minutes out");
  // A double click a few seconds later reuses the same idempotency key (same session).
  await createPayment(founding, site, { gateway: "stripe" }, "https://ready.example.test", { ...env, now: () => (NOW + 5) * 1000 });
  assertEquals(calls[1].init.headers["Idempotency-Key"], calls[0].init.headers["Idempotency-Key"]);
  // Totals that do not add up never reach Stripe.
  await assertRejects(() => createPayment({ ...founding, total_cents: 100 }, site, { gateway: "stripe" }, "https://ready.example.test", env), /do not add up/);
  assertEquals(calls.length, 2);
  // A Stripe error is surfaced, not swallowed.
  const failing = (() => Promise.resolve(new Response(JSON.stringify({ error: { message: "Invalid API Key" } }), { status: 401 }))) as unknown as typeof fetch;
  await assertRejects(() => createPayment(founding, site, { gateway: "stripe" }, "https://ready.example.test", { ...env, fetch: failing }), /Invalid API Key/);
});

// ---------------------------------------------------------------- webhook routing
function recorder(result: Any = { ok: true }) {
  const calls: { fn: string; args: Any }[] = [];
  const rpc = (fn: string, args: Any) => { calls.push({ fn, args }); return Promise.resolve(result); };
  return { calls, rpc };
}

Deno.test("webhook: a paid checkout session confirms the payment with Stripe's amount", async () => {
  const r = recorder();
  const event = { type: "checkout.session.completed", data: { object: {
    id: "cs_1", payment_status: "paid", client_reference_id: founding.token, amount_total: 64000,
    payment_intent: "pi_1", customer: "cus_1", subscription: null, metadata: { token: founding.token } } } };
  const out = await handleStripeEvent(event, r.rpc);
  assertEquals(out.status, 200);
  assertEquals(r.calls, [{ fn: "confirm_payment", args: { p_token: founding.token, p_gateway: "stripe", p_ref: "pi_1",
    p_amount_cents: 64000, p_gateway_customer: "cus_1", p_gateway_subscription: null } }]);
});

Deno.test("webhook: subscription checkout passes the subscription id; unpaid sessions do nothing", async () => {
  const r = recorder();
  await handleStripeEvent({ type: "checkout.session.completed", data: { object: { id: "cs_2", payment_status: "paid",
    client_reference_id: essential.token, amount_total: 14000, payment_intent: null, customer: { id: "cus_2" }, subscription: "sub_2" } } }, r.rpc);
  assertEquals(r.calls[0].args, { p_token: essential.token, p_gateway: "stripe", p_ref: "cs_2", p_amount_cents: 14000,
    p_gateway_customer: "cus_2", p_gateway_subscription: "sub_2" });
  const r2 = recorder();
  const out = await handleStripeEvent({ type: "checkout.session.completed", data: { object: { id: "cs_3", payment_status: "unpaid", client_reference_id: "x" } } }, r2.rpc);
  assertEquals([out.status, r2.calls.length], [200, 0]);
  const r3 = recorder();
  await handleStripeEvent({ type: "checkout.session.expired", data: { object: { id: "cs_4" } } }, r3.rpc);
  assertEquals(r3.calls.length, 0);
});

Deno.test("webhook: a refused confirmation (no spot left) is acknowledged, a database failure is not", async () => {
  const r = recorder({ ok: false, error: "overflow" });
  const event = { type: "checkout.session.completed", data: { object: { id: "cs_5", payment_status: "paid", client_reference_id: "t", amount_total: 64000 } } };
  const out = await handleStripeEvent(event, r.rpc);
  assertEquals(out.status, 200);
  assertEquals(out.body.result.error, "overflow");
  await assertRejects(() => handleStripeEvent(event, () => Promise.reject(new Error("db down"))), /db down/);
});

Deno.test("webhook: weekly renewals are recorded once per cycle invoice; old and new invoice shapes both work", async () => {
  const r = recorder({ ok: true, delivery_date: "2027-01-12" });
  await handleStripeEvent({ type: "invoice.paid", data: { object: { id: "in_1", billing_reason: "subscription_cycle", subscription: "sub_2", amount_paid: 14000 } } }, r.rpc);
  await handleStripeEvent({ type: "invoice.paid", data: { object: { id: "in_2", billing_reason: "subscription_cycle", amount_paid: 14000,
    parent: { type: "subscription_details", subscription_details: { subscription: "sub_2" } } } } }, r.rpc);
  await handleStripeEvent({ type: "invoice.paid", data: { object: { id: "in_0", billing_reason: "subscription_create", subscription: "sub_2", amount_paid: 14000 } } }, r.rpc);
  assertEquals(r.calls, [
    { fn: "record_renewal", args: { p_gateway: "stripe", p_subscription_ref: "sub_2", p_ref: "in_1", p_amount_cents: 14000 } },
    { fn: "record_renewal", args: { p_gateway: "stripe", p_subscription_ref: "sub_2", p_ref: "in_2", p_amount_cents: 14000 } },
  ]);
  assertEquals(invoiceSubscriptionId({ subscription: { id: "sub_9" } }), "sub_9");
  assertEquals(invoiceSubscriptionId({}), null);
  const f = recorder();
  await handleStripeEvent({ type: "invoice.payment_failed", data: { object: { id: "in_3", subscription: "sub_2", amount_due: 14000 } } }, f.rpc);
  assertEquals(f.calls, [{ fn: "record_failed_payment", args: { p_gateway: "stripe", p_subscription_ref: "sub_2", p_ref: "in_3", p_amount_cents: 14000 } }]);
});

// ---------------------------------------------------------------- mailer
Deno.test("mailer: without a provider key nothing is sent and the reason is reported", async () => {
  const email = { subject: "s", html: "<p>h</p>", text: "t" };
  assertEquals(await sendEmail("id-1", "a@example.com", email, {}), { ok: false, ref: null, error: "email provider not configured" });
  const calls: Any[] = [];
  const fakeFetch = ((url: string, init: Any) => { calls.push({ url, init }); return Promise.resolve(new Response(JSON.stringify({ id: "re_1" }), { status: 200 })); }) as unknown as typeof fetch;
  const ok = await sendEmail("id-1", "a@example.com", email, { resendApiKey: "re_x", from: "FAMESA Ready <hello@example.test>", replyTo: "s@example.test", fetch: fakeFetch });
  assertEquals(ok, { ok: true, ref: "re_1", error: null });
  assertEquals(calls[0].url, "https://api.resend.com/emails");
  assertEquals(calls[0].init.headers["Idempotency-Key"], "famesa-outbox-id-1");
  assertEquals(JSON.parse(calls[0].init.body), { from: "FAMESA Ready <hello@example.test>", to: ["a@example.com"], subject: "s", html: "<p>h</p>", text: "t", reply_to: "s@example.test" });
  const bad = (() => Promise.resolve(new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 }))) as unknown as typeof fetch;
  assertEquals((await sendEmail("id-2", "a@example.com", email, { resendApiKey: "re_x", from: "x@example.test", fetch: bad })).error, "Resend 403: domain not verified");
});
