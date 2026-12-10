import { assert, assertEquals, assertIncludes, assertNotIncludes } from "./assert.ts";
import { waitlistVerifyEmail, waitlistVerifyUrl } from "../_shared/emails.ts";
import { senderFrom } from "../_shared/mailer.ts";
import { clientIp, joinWaitlist, type WaitlistDeps } from "../_shared/waitlist.ts";
import fixtures from "./fixtures.json" with { type: "json" };

// deno-lint-ignore no-explicit-any
type Any = any;
const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const site = { ...fixtures.site, brand: { ...fixtures.site.brand, site_url: "https://ready.example.test/" } };
const KEY = "re_test_key";

/** A fake database and a fake Resend, recording every call. */
function world(opts: { signup?: Any; resendStatus?: number; env?: Record<string, string>; site?: Any } = {}) {
  const calls: { fn: string; args: Any }[] = [];
  const mail: Any[] = [];
  const env: Record<string, string> = { RESEND_API_KEY: KEY, ...(opts.env ?? {}) };
  const deps: WaitlistDeps = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      if (fn === "get_site") return Promise.resolve(opts.site ?? site);
      if (fn === "waitlist_signup") {
        return Promise.resolve(opts.signup ?? { ok: true, send: true, state: "sent", email: args!.p && (args!.p as Any).email, token: TOKEN, link_days: 7 });
      }
      return Promise.resolve(null);
    },
    env: (n) => env[n],
    fetch: ((url: string, init: Any) => {
      mail.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      const status = opts.resendStatus ?? 200;
      return Promise.resolve(new Response(JSON.stringify(status === 200 ? { id: "re_1" } : { message: "domain not verified" }), { status }));
    }) as unknown as typeof fetch,
    newId: () => "fixed-id",
  };
  return { deps, calls, mail };
}
const person = { name: "  Wendy Waiter ", email: " Wendy@Example.com ", phone: "204 555 0000", plan_interest: "weekly-ready", reason: "founding_full" };

Deno.test("waitlist: a sign-up is stored unverified and the verification email is sent from the brand address", async () => {
  const w = world();
  const out = await joinWaitlist(person, "203.0.113.9", w.deps);
  assertEquals(out, { status: 200, body: { ok: true, state: "check_email" } });
  assertEquals(w.calls.map((c) => c.fn), ["get_site", "waitlist_signup"]);
  assertEquals(w.calls[1].args, { p: { name: "Wendy Waiter", email: "wendy@example.com", phone: "204 555 0000", plan_interest: "weekly-ready", reason: "founding_full" }, p_ip: "203.0.113.9" });
  assertEquals(w.mail.length, 1);
  const m = w.mail[0];
  assertEquals(m.url, "https://api.resend.com/emails");
  assertEquals(m.headers.Authorization, `Bearer ${KEY}`);
  assertEquals(m.headers["Idempotency-Key"], "famesa-outbox-waitlist-fixed-id");
  assertEquals(m.body.from, "FAMESA Ready <anthony@famesa.catering>");
  assertEquals(m.body.to, ["wendy@example.com"]);
  assertEquals(m.body.reply_to, "anthony@famesa.catering");
  assertEquals(m.body.subject, "Confirm your email for the FAMESA Ready waitlist");
  const link = `https://ready.example.test/waitlist.html?confirm=${TOKEN}`;
  assertIncludes(m.body.text, `Confirm my email: ${link}`);
  assertIncludes(m.body.html, `href="${link}"`);
  // Nothing the visitor typed is repeated in an email to an address that is not confirmed yet.
  for (const part of [m.body.subject, m.body.text, m.body.html]) {
    assertNotIncludes(part, "Wendy"); assertNotIncludes(part, "204 555");
  }
  // The reply to the browser never carries the token.
  assertNotIncludes(JSON.stringify(out), TOKEN);
});

Deno.test("waitlist: EMAIL_FROM, when set, replaces the default sender", async () => {
  const w = world({ env: { EMAIL_FROM: "FAMESA Ready <hello@example.test>", EMAIL_REPLY_TO: "replies@example.test" } });
  await joinWaitlist(person, "203.0.113.9", w.deps);
  assertEquals(w.mail[0].body.from, "FAMESA Ready <hello@example.test>");
  assertEquals(w.mail[0].body.reply_to, "replies@example.test");
  assertEquals(senderFrom("", { brand: { name: "FAMESA Ready", support_email: "anthony@famesa.catering" } }), "FAMESA Ready <anthony@famesa.catering>");
  assertEquals(senderFrom(null, { brand: { name: 'Bad "Name" <x>', support_email: "a@example.test" } }), "Bad Name x <a@example.test>");
  assertEquals(senderFrom(undefined, { brand: { name: "FAMESA Ready", support_email: "" } }), null);
  assertEquals(senderFrom(undefined, { brand: { support_email: "not an address" } }), null);
});

Deno.test("waitlist: a repeat, a confirmed address and a new sign-up all get the same reply", async () => {
  for (const state of ["already_verified", "recently_sent"]) {
    const w = world({ signup: { ok: true, send: false, state } });
    assertEquals(await joinWaitlist(person, "203.0.113.9", w.deps), { status: 200, body: { ok: true, state: "check_email" } });
    assertEquals(w.mail.length, 0, `${state}: no second email`);
  }
});

Deno.test("waitlist: bad details and limits are reported without sending anything", async () => {
  for (const bad of [{ ...person, name: "W" }, { ...person, email: "wendy@example" }, { ...person, email: "" }, {}, null, "x", { name: 5, email: [] }]) {
    const w = world();
    assertEquals(await joinWaitlist(bad, "203.0.113.9", w.deps), { status: 200, body: { ok: false, error: "invalid_details" } });
    assertEquals(w.calls.length, 0, "the database is not called");
  }
  for (const error of ["rate_limited", "too_many_emails", "try_later", "invalid_details"]) {
    const w = world({ signup: { ok: false, error } });
    assertEquals(await joinWaitlist(person, "203.0.113.9", w.deps), { status: 200, body: { ok: false, error } });
    assertEquals(w.mail.length, 0);
  }
});

Deno.test("waitlist: a filled hidden field is treated as a script and nothing happens", async () => {
  const w = world();
  assertEquals(await joinWaitlist({ ...person, hp: "https://spam.example" }, "203.0.113.9", w.deps), { status: 200, body: { ok: true, state: "check_email" } });
  assertEquals(w.calls.length, 0);
  assertEquals(w.mail.length, 0);
});

Deno.test("waitlist: without the Resend key or the site address nothing is stored", async () => {
  const noKey = world({ env: { RESEND_API_KEY: "" } });
  assertEquals(await joinWaitlist(person, "203.0.113.9", noKey.deps), { status: 503, body: { ok: false, error: "email_not_ready" } });
  assertEquals(noKey.calls.map((c) => c.fn), ["get_site"]);
  const noUrl = world({ site: { ...site, brand: { ...site.brand, site_url: "" } } });
  assertEquals((await joinWaitlist(person, "203.0.113.9", noUrl.deps)).body, { ok: false, error: "email_not_ready" });
  assertEquals(noUrl.calls.map((c) => c.fn), ["get_site"]);
  // SITE_URL is the fallback when settings hold no address. The page's own Origin header is never used.
  const envUrl = world({ site: { ...site, brand: { ...site.brand, site_url: "" } }, env: { SITE_URL: "https://env.example.test" } });
  await joinWaitlist(person, "203.0.113.9", envUrl.deps);
  assertIncludes(envUrl.mail[0].body.text, `https://env.example.test/waitlist.html?confirm=${TOKEN}`);
});

Deno.test("waitlist: when Resend refuses the email the visitor can try again at once", async () => {
  const w = world({ resendStatus: 403 });
  assertEquals(await joinWaitlist(person, "203.0.113.9", w.deps), { status: 502, body: { ok: false, error: "send_failed" } });
  assertEquals(w.calls.map((c) => c.fn), ["get_site", "waitlist_signup", "waitlist_send_failed"]);
  assertEquals(w.calls[2].args, { p_email: "wendy@example.com" });
});

Deno.test("waitlist: the verification email is clean and the visitor address is read safely", () => {
  const ctx = { site, site_url: "" };
  const out = waitlistVerifyEmail(TOKEN, 7, ctx);
  assertEquals(waitlistVerifyUrl(TOKEN, ctx), `https://ready.example.test/waitlist.html?confirm=${TOKEN}`);
  assertIncludes(out.text, "The link works for 7 days.");
  assertIncludes(waitlistVerifyEmail(TOKEN, 1, ctx).text, "The link works for 1 day.");
  assertIncludes(out.text, "If you did not ask to join");
  assertIncludes(out.text, "FAMESA Ready, Winnipeg, Manitoba");
  assertIncludes(out.text, "anthony@famesa.catering");
  assert(out.html.startsWith("<!doctype html>"));
  assert(!/<script/i.test(out.html));
  for (const part of [out.subject, out.text, out.html]) {
    assert(!/undefined|null|NaN|\[object Object\]/.test(part), "no leaked value");
    for (const f of [/fast win/i, /first access/i, /free dessert/i, /first pick/i, /\bpause/i, /\bskip/i, /promo code/i, /—/, /–/]) assert(!f.test(part), `forbidden wording ${f}`);
  }
  let threw = false;
  try { waitlistVerifyEmail(TOKEN, 7, { site: { brand: {} }, site_url: "" }); } catch { threw = true; }
  assert(threw, "no link, no email");

  assertEquals(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" })), "203.0.113.9");
  assertEquals(clientIp(new Headers({ "x-real-ip": "198.51.100.7" })), "198.51.100.7");
  assertEquals(clientIp(new Headers()), "unknown");
});
