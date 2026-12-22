import { assert, assertEquals, assertRejects } from "./assert.ts";
import { createPayment } from "../_shared/gateways.ts";
import {
  handleSquareEvent, signSquarePayload, squareBase, squareNote, squarePaymentLinkBody, squareStatus,
  tokenFromSquareNote, verifySquareSignature,
} from "../_shared/square.ts";
import fixtures from "./fixtures.json" with { type: "json" };

// deno-lint-ignore no-explicit-any
type Any = any;
const site = fixtures.site as Any;
const founding = fixtures.checkouts["weekly-ready"] as Any;
const essential = fixtures.checkouts["essential"] as Any;
const lifestyle = fixtures.checkouts["lifestyle"] as Any;
const SITE = "https://ready.example.test/";
const HOOK = "https://example.supabase.co/functions/v1/payment-webhook";
const KEY = "sq-test-key";

/** A stand-in for Square's API that records what it was asked. */
function fakeSquare(replies: Record<string, { status?: number; body: Any }>) {
  const calls: { method: string; url: string; headers: Record<string, string>; body: Any }[] = [];
  const f = ((url: string, init: Any) => {
    const u = String(url);
    calls.push({ method: init.method, url: u, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const key = Object.keys(replies).find((k) => u.endsWith(k));
    const r = key ? replies[key] : { status: 404, body: { errors: [{ code: "NOT_FOUND", detail: "no such path" }] } };
    return Promise.resolve(new Response(JSON.stringify(r.body), { status: r.status ?? 200 }));
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}
const LINK_OK = { body: { payment_link: { id: "LINK1", version: 1, order_id: "ORDER1", url: "https://square.link/u/abc", long_url: "https://checkout.square.site/x" } } };
const LOCATION_OK = { body: { location: { id: "LOC9", name: "FAMESA", business_name: "FAMESA Catering", currency: "CAD", country: "CA", status: "ACTIVE", capabilities: ["CREDIT_CARD_PROCESSING"] } } };

// ---------------------------------------------------------------- signature
Deno.test("Square signature: matches a value worked out independently, and a signed raw body is accepted", async () => {
  const body = '{"type":"payment.updated","event_id":"e1"}';
  // Computed outside this code base: base64(HMAC-SHA256("sq-test-key", url + body)).
  assertEquals(await signSquarePayload(body, KEY, HOOK), "ieg/lTJD9wcynHRCbEJFymuc8vKRAfyTrwKuffpEIDQ=");
  assertEquals(await verifySquareSignature(body, "ieg/lTJD9wcynHRCbEJFymuc8vKRAfyTrwKuffpEIDQ=", KEY, HOOK), { ok: true });
});

Deno.test("Square signature: tampered body, wrong key, wrong address or missing header are rejected", async () => {
  const body = JSON.stringify({ type: "payment.updated", data: { object: { payment: { amount_money: { amount: 64000 } } } } });
  const sig = await signSquarePayload(body, KEY, HOOK);
  assertEquals((await verifySquareSignature(body.replace("64000", "100"), sig, KEY, HOOK)).reason, "signature mismatch");
  assertEquals((await verifySquareSignature(body + " ", sig, KEY, HOOK)).reason, "signature mismatch");
  assertEquals((await verifySquareSignature(body, sig, "other-key", HOOK)).reason, "signature mismatch");
  assertEquals((await verifySquareSignature(body, sig, KEY, HOOK + "/")).reason, "signature mismatch");
  assertEquals((await verifySquareSignature(body, sig.toLowerCase(), KEY, HOOK)).reason, "signature mismatch");
  assertEquals((await verifySquareSignature(body, null, KEY, HOOK)).reason, "missing signature header");
  assertEquals((await verifySquareSignature(body, "", KEY, HOOK)).reason, "missing signature header");
  assertEquals((await verifySquareSignature(body, sig, "", HOOK)).reason, "webhook signature key not configured");
  assertEquals((await verifySquareSignature(body, sig, KEY, "")).reason, "webhook URL not configured");
});

// ---------------------------------------------------------------- payment link
Deno.test("Square payment page: Founding 24 is one $640 CAD payment that carries the checkout", () => {
  const b = squarePaymentLinkBody(founding, site, SITE, "LOC1");
  assertEquals(b.quick_pay.price_money, { amount: 64000, currency: "CAD" });
  assertEquals(b.quick_pay.location_id, "LOC1");
  assertEquals(b.quick_pay.name, "FAMESA Ready Founding 24: Weekly Ready, 4 weeks upfront");
  assertEquals(b.checkout_options.redirect_url, `https://ready.example.test/checkout.html?token=${founding.token}&paid=1`);
  assertEquals(b.checkout_options.allow_tipping, false);
  assertEquals(b.checkout_options.ask_for_shipping_address, false);
  assertEquals(b.checkout_options.merchant_support_email, "anthony@famesa.catering");
  assertEquals(b.pre_populated_data, { buyer_email: "jordan@example.com" });
  assertEquals(b.payment_note, `FAMESA Ready order ${founding.token}`);
  assertEquals(tokenFromSquareNote(b.payment_note), founding.token);
});

Deno.test("Square payment page: a regular plan is charged its first week, delivery included", () => {
  const e = squarePaymentLinkBody(essential, site, SITE, "LOC1");
  assertEquals(e.quick_pay.price_money, { amount: 14000, currency: "CAD" });
  assertEquals(e.quick_pay.name, "FAMESA Ready Essential: 6 meals, first week (includes $8 delivery)");
  const l = squarePaymentLinkBody(lifestyle, site, SITE, "LOC1");
  assertEquals(l.quick_pay.price_money, { amount: 21600, currency: "CAD" });
  assertEquals(l.quick_pay.name, "FAMESA Ready Lifestyle: 12 meals, first week");
});

Deno.test("Square adapter: asks Square for the page, sends the customer there and keeps the order id", async () => {
  const sq = fakeSquare({ "/v2/online-checkout/payment-links": LINK_OK });
  const env = { squareAccessToken: "tok", squareLocationId: "LOC1", fetch: sq.fetch };
  const r = await createPayment(founding, site, { gateway: "square" }, SITE, env);
  assertEquals(r, { mode: "redirect", url: "https://square.link/u/abc", gatewayRef: "ORDER1" });
  assertEquals(sq.calls.length, 1);
  assertEquals(sq.calls[0].method, "POST");
  assertEquals(sq.calls[0].url, "https://connect.squareup.com/v2/online-checkout/payment-links");
  assertEquals(sq.calls[0].headers["Authorization"], "Bearer tok");
  assertEquals(sq.calls[0].headers["Square-Version"], undefined);
  assertEquals(sq.calls[0].body.quick_pay.price_money.amount, 64000);
  assert(/^famesa-0464d127-ef88-4369-9110-db0f1869f326-[0-9a-f]{16}$/.test(sq.calls[0].body.idempotency_key));
  assert(sq.calls[0].body.idempotency_key.length <= 192);
  // The same checkout asked for again uses the same key, so Square hands back the same page.
  await createPayment(founding, site, { gateway: "square" }, SITE, env);
  assertEquals(sq.calls[1].body.idempotency_key, sq.calls[0].body.idempotency_key);
  // A different checkout never shares a key.
  await createPayment(essential, site, { gateway: "square" }, SITE, env);
  assert(sq.calls[2].body.idempotency_key !== sq.calls[0].body.idempotency_key);
});

Deno.test("Square adapter: without a location id it uses the account's main location; sandbox and version are honoured", async () => {
  const sq = fakeSquare({ "/v2/locations/main": LOCATION_OK, "/v2/online-checkout/payment-links": LINK_OK });
  await createPayment(founding, site, { gateway: "square" }, SITE,
    { squareAccessToken: "tok", squareEnvironment: "sandbox", squareVersion: "2026-12-16", fetch: sq.fetch });
  assertEquals(sq.calls.map((c) => c.method + " " + c.url), [
    "GET https://connect.squareupsandbox.com/v2/locations/main",
    "POST https://connect.squareupsandbox.com/v2/online-checkout/payment-links"]);
  assertEquals(sq.calls[1].body.quick_pay.location_id, "LOC9");
  assertEquals(sq.calls[1].headers["Square-Version"], "2026-12-16");
  assertEquals(squareBase("Sandbox "), "https://connect.squareupsandbox.com");
  assertEquals(squareBase(undefined), "https://connect.squareup.com");
});

Deno.test("Square adapter: missing token, a non-CAD account, bad totals and Square's own errors stop the payment", async () => {
  const ok = fakeSquare({ "/v2/online-checkout/payment-links": LINK_OK });
  await assertRejects(() => createPayment(founding, site, { gateway: "square" }, SITE, { fetch: ok.fetch }), /SQUARE_ACCESS_TOKEN/);
  await assertRejects(() => createPayment(founding, site, { gateway: "square" }, "", { squareAccessToken: "tok", fetch: ok.fetch }), /site URL/);
  await assertRejects(() => createPayment({ ...founding, total_cents: 63900 }, site, { gateway: "square" }, SITE,
    { squareAccessToken: "tok", squareLocationId: "L", fetch: ok.fetch }), /do not add up/);
  assertEquals(ok.calls.length, 0, "nothing was sent to Square");
  const usd = fakeSquare({ "/v2/locations/main": { body: { location: { ...LOCATION_OK.body.location, currency: "USD" } } } });
  await assertRejects(() => createPayment(founding, site, { gateway: "square" }, SITE, { squareAccessToken: "tok", fetch: usd.fetch }), /USD, not CAD/);
  const bad = fakeSquare({ "/v2/online-checkout/payment-links": { status: 401, body: { errors: [{ category: "AUTHENTICATION_ERROR", code: "UNAUTHORIZED", detail: "This request could not be authorized." }] } } });
  await assertRejects(() => createPayment(founding, site, { gateway: "square" }, SITE,
    { squareAccessToken: "tok", squareLocationId: "L", fetch: bad.fetch }), /Square: UNAUTHORIZED: This request could not be authorized\./);
});

// ---------------------------------------------------------------- webhook events
const paymentEvent = (payment: Any, type = "payment.updated") => ({
  merchant_id: "M1", type, event_id: "ev-1", created_at: "2026-12-22T18:00:00Z",
  data: { type: "payment", id: payment.id, object: { payment } },
});
function recorder(reply: (fn: string, args: Any) => Any = () => ({ ok: true })) {
  const calls: { fn: string; args: Any }[] = [];
  const rpc = (fn: string, args: Any) => { calls.push({ fn, args }); return Promise.resolve(reply(fn, args)); };
  return { calls, rpc };
}
const PAID = {
  id: "PAY1", status: "COMPLETED", order_id: "ORDER1", customer_id: "CUST1", location_id: "LOC1",
  amount_money: { amount: 64000, currency: "CAD" }, total_money: { amount: 64000, currency: "CAD" },
  note: squareNote(founding.token),
};

Deno.test("Square webhook: a completed payment confirms its checkout with Square's own amount", async () => {
  const r = recorder();
  const out = await handleSquareEvent(paymentEvent(PAID), r.rpc);
  assertEquals(r.calls, [{ fn: "confirm_payment", args: {
    p_token: founding.token, p_gateway: "square", p_ref: "PAY1", p_amount_cents: 64000,
    p_gateway_customer: "CUST1", p_gateway_subscription: null } }]);
  assertEquals(out, { status: 200, body: { received: true, type: "payment.updated", result: { ok: true, error: null, already: false } } });
  // payment.created is handled the same way when it already says COMPLETED.
  const c = recorder();
  await handleSquareEvent(paymentEvent(PAID, "payment.created"), c.rpc);
  assertEquals(c.calls.length, 1);
});

Deno.test("Square webhook: a tip is never counted as payment for the order", async () => {
  const r = recorder();
  await handleSquareEvent(paymentEvent({ ...PAID, tip_money: { amount: 500, currency: "CAD" }, total_money: { amount: 64500, currency: "CAD" } }), r.rpc);
  assertEquals(r.calls[0].args.p_amount_cents, 64000);
});

Deno.test("Square webhook: without the note, the saved Square order finds the checkout", async () => {
  const r = recorder((fn) => fn === "checkout_token_for_gateway_ref" ? founding.token : { ok: true });
  await handleSquareEvent(paymentEvent({ ...PAID, note: undefined }), r.rpc);
  assertEquals(r.calls[0], { fn: "checkout_token_for_gateway_ref", args: { p_gateway: "square", p_ref: "ORDER1" } });
  assertEquals(r.calls[1].fn, "confirm_payment");
  assertEquals(r.calls[1].args.p_token, founding.token);
});

Deno.test("Square webhook: in-person sales, unfinished payments and other events are acknowledged and ignored", async () => {
  const r = recorder(() => null);
  // A sale at the till: no website note, and its order belongs to no checkout.
  let out = await handleSquareEvent(paymentEvent({ ...PAID, note: "Table 4" }), r.rpc);
  assertEquals(out, { status: 200, body: { received: true, ignored: "not a website checkout" } });
  assertEquals(r.calls.map((c) => c.fn), ["checkout_token_for_gateway_ref"]);
  // A note that only contains an order reference inside other text is not trusted.
  assertEquals(tokenFromSquareNote(`please see FAMESA Ready order ${founding.token} thanks`), null);
  assertEquals(tokenFromSquareNote(founding.token), null);
  for (const status of ["APPROVED", "PENDING", "CANCELED", "FAILED", undefined]) {
    const q = recorder();
    out = await handleSquareEvent(paymentEvent({ ...PAID, status }), q.rpc);
    assertEquals(out.status, 200);
    assertEquals(q.calls.length, 0, `status ${status} records nothing`);
  }
  const q = recorder();
  assertEquals((await handleSquareEvent({ type: "refund.created", data: {} }, q.rpc)).body, { received: true, ignored: "refund.created" });
  assertEquals((await handleSquareEvent({}, q.rpc)).body, { received: true, ignored: "unknown event" });
  // Money in another currency is never recorded as the order's payment.
  out = await handleSquareEvent(paymentEvent({ ...PAID, amount_money: { amount: 64000, currency: "USD" } }), q.rpc);
  assertEquals(out.body.ignored, "payment is not a whole CAD amount");
  assertEquals(q.calls.length, 0);
});

Deno.test("Square webhook: a refused confirmation is acknowledged, a database failure is not swallowed", async () => {
  const r = recorder(() => ({ ok: false, error: "amount_mismatch" }));
  const out = await handleSquareEvent(paymentEvent({ ...PAID, amount_money: { amount: 100, currency: "CAD" } }), r.rpc);
  assertEquals(out.body.result, { ok: false, error: "amount_mismatch", already: false });
  await assertRejects(() => handleSquareEvent(paymentEvent(PAID), () => Promise.reject(new Error("database is down"))), /database is down/);
});

// ---------------------------------------------------------------- connection check
Deno.test("Square connection check: says what is missing, and never returns a secret", async () => {
  let s = await squareStatus({}, false, HOOK);
  assertEquals(s.ready, false);
  assertEquals(s.access_token_set, false);
  assertEquals(s.problems.length, 2);
  assertEquals(s.webhook_url, HOOK);

  const sq = fakeSquare({ "/v2/locations/main": LOCATION_OK });
  s = await squareStatus({ accessToken: "secret-token-value", fetch: sq.fetch }, true, HOOK);
  assertEquals(s.ready, true);
  assertEquals(s.environment, "production");
  assertEquals(s.location, { id: "LOC9", name: "FAMESA", business_name: "FAMESA Catering", currency: "CAD", country: "CA", status: "ACTIVE", card_processing: true });
  assert(!JSON.stringify(s).includes("secret-token-value"));

  const off = fakeSquare({ "/v2/locations/LOC2": { body: { location: { ...LOCATION_OK.body.location, id: "LOC2", currency: "USD", status: "INACTIVE", capabilities: [] } } } });
  s = await squareStatus({ accessToken: "tok", locationId: "LOC2", environment: "sandbox", fetch: off.fetch }, true, HOOK);
  assertEquals(s.environment, "sandbox");
  assertEquals(s.ready, false);
  assertEquals(s.problems.length, 3);

  const denied = fakeSquare({ "/v2/locations/main": { status: 401, body: { errors: [{ code: "UNAUTHORIZED", detail: "This request could not be authorized." }] } } });
  s = await squareStatus({ accessToken: "tok", fetch: denied.fetch }, true, HOOK);
  assertEquals(s.ready, false);
  assert(/did not accept the access token/.test(s.problems[0]));
});
