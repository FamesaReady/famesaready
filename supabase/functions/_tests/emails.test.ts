import { assert, assertEquals, assertIncludes, assertNotIncludes } from "./assert.ts";
import { type EmailContext, render, TEMPLATES } from "../_shared/emails.ts";
import fixtures from "./fixtures.json" with { type: "json" };

// deno-lint-ignore no-explicit-any
type Any = any;
const SITE_URL = "https://ready.example.test";
const ctx: EmailContext = { site: fixtures.site, guides: fixtures.guides, first_delivery_date: fixtures.first_delivery_date, site_url: SITE_URL };
const emails: Any[] = fixtures.emails;
const payloadFor = (template: string, where: (p: Any) => boolean = () => true) =>
  emails.find((e) => e.template === template && where(e.payload))!.payload;

// Wording the builder print removed from all customer copy.
const FORBIDDEN = [/fast win/i, /first access/i, /free dessert/i, /first pick/i, /\bpause/i, /\bskip/i,
  /\banchor/i, /chef special/i, /chef's special/i, /promo code/i, /money[- ]back/i, /—/, /–/];

function checkClean(label: string, out: { subject: string; html: string; text: string }) {
  for (const part of [out.subject, out.text, out.html]) {
    assert(part.trim().length > 0, `${label}: empty part`);
    assert(!/\{[a-z_]+\}/.test(part.replace(/<style[\s\S]*?<\/style>/g, "")), `${label}: leftover placeholder`);
    assert(!/undefined|null|NaN|\[object Object\]/.test(part), `${label}: leaked value in\n${part.slice(0, 600)}`);
    for (const f of FORBIDDEN) assert(!f.test(part), `${label}: forbidden wording ${f}`);
  }
  assertIncludes(out.text, "FAMESA Ready, Winnipeg, Manitoba", label);
  assertIncludes(out.text, "anthony@famesa.catering", label);
  assertIncludes(out.text, "Instagram @famesa.ready", label);
  assertNotIncludes(out.text, "@famesa.catering\nInstagram @famesa.catering", label);
  assert(out.html.startsWith("<!doctype html>"), `${label}: html document`);
  assert(!/<script/i.test(out.html), `${label}: no scripts`);
}

Deno.test("every queued email from the database renders cleanly", () => {
  const seen = new Set<string>();
  for (const e of emails) {
    seen.add(e.template);
    checkClean(e.template, render(e.template, e.payload, ctx));
    // Also with no site address known: no broken relative links.
    const bare = render(e.template, e.payload, { ...ctx, site_url: "" });
    checkClean(e.template + " (no site url)", bare);
    assert(!/href="\//.test(bare.html), `${e.template}: relative link without a site url`);
  }
  assertEquals([...seen].sort(), [...TEMPLATES].sort(), "the fixtures cover every template");
});

Deno.test("payment confirmation: Founding 24, exact total, operational date, guarantee from the single source", () => {
  const p = payloadFor("payment_confirmation", (x) => x.checkout.is_founding);
  const out = render("payment_confirmation", p, ctx);
  assertEquals(out.subject, "You're in. Founding 24 is confirmed.");
  for (const s of ["Hi Jordan,", "Weekly Ready: 8 meals a week", "Founding 24: Member #1", "Total paid: $640 CAD",
    "Delivery: Free for your first month", "First delivery: Tuesday, January 5, 2027", "Then: Every Tuesday",
    "4-100 Main St", "R3C 1A1", "Your guides arrive by email within 24 hours.",
    "The window runs Wednesday to Friday for the following Tuesday",
    "First Week Replacement Guarantee", fixtures.site.guarantee.text,
    "Commitment: 4 weeks, paid upfront: $640 in one payment.",
    "Deadline: Ends December 27, 2026, or when all 24 spots are taken, whichever comes first.",
    `Open your account: ${SITE_URL}/account.html`]) assertIncludes(out.text, s);
  assertIncludes(out.html, `href="${SITE_URL}/account.html"`);
});

Deno.test("payment confirmation: regular plans show their own totals and picks; no Founding 24 terms", () => {
  const ess = render("payment_confirmation", payloadFor("payment_confirmation", (x) => x.checkout.plan.slug === "essential"), ctx);
  for (const s of ["Essential: 6 meals a week", "Covers: Your first week", "Delivery: $8", "Total paid: $140 CAD", "- 4 x Test dish 1", "- 2 x Test dish 5"]) assertIncludes(ess.text, s);
  assertNotIncludes(ess.text, "Founding 24");
  assertNotIncludes(ess.text, "Price lock");
  const life = render("payment_confirmation", payloadFor("payment_confirmation", (x) => x.checkout.plan.slug === "lifestyle"), ctx);
  for (const s of ["Lifestyle: 12 meals a week", "Delivery: Free delivery", "Total paid: $216 CAD", "- 12 x Test dish 2"]) assertIncludes(life.text, s);
});

Deno.test("an admin edit to the guarantee changes the email", () => {
  const site = structuredClone(fixtures.site);
  site.guarantee.text = "Edited wording, good until {deadline}.";
  const out = render("payment_confirmation", payloadFor("payment_confirmation"), { ...ctx, site });
  assertIncludes(out.text, "Edited wording, good until December 27, 2026.");
  assertNotIncludes(out.text, fixtures.site.guarantee.text);
});

Deno.test("guides email: lists the three guides with links, and includes a body once written", () => {
  const out = render("guides", payloadFor("guides"), ctx);
  for (const g of fixtures.guides) {
    assertIncludes(out.text, g.title.toUpperCase());
    assertIncludes(out.text, `${SITE_URL}/guides.html#${g.slug}`);
  }
  const guides = structuredClone(fixtures.guides) as Any[];
  guides[0].body = "## Fridge\nKeep meals cold.\n\n- Step one\n- Step two <b>bold</b>";
  const withBody = render("guides", payloadFor("guides"), { ...ctx, guides });
  for (const s of ["Fridge:", "Keep meals cold.", "- Step one"]) assertIncludes(withBody.text, s);
  assertIncludes(withBody.html, "Step two &lt;b&gt;bold&lt;/b&gt;", "guide text is escaped");
});

Deno.test("order window emails give the delivery day, the close in Winnipeg time and the account link", () => {
  const open = render("window_open", payloadFor("window_open", (p) => p.delivery_date === "2027-01-05"), ctx);
  assertEquals(open.subject, "Your order window is open for Tuesday, January 5");
  assert(/The window closes Friday, January 1 at \d{1,2}:59 p\.m\., Winnipeg time\./.test(open.text), open.text);
  assertIncludes(open.text, `Pick your meals: ${SITE_URL}/account.html`);
  const closing = render("window_closing", payloadFor("window_closing"), ctx);
  assertIncludes(closing.text, "You have not picked your meals for Tuesday, January 5 yet.");
  assertIncludes(closing.text, "After that, picks lock and the cook list is final.");
});

Deno.test("delivery emails: reminder carries address and notes; delivered carries the eat-first order", () => {
  const rem = render("delivery_reminder", payloadFor("delivery_reminder", (p) => p.address.delivery_notes), ctx);
  for (const s of ["Your meals arrive Tuesday, January 5.", "4-100 Main St", "Delivery notes: Buzz 12, leave at the door"]) assertIncludes(rem.text, s);
  const noNotes = render("delivery_reminder", payloadFor("delivery_reminder", (p) => !p.address.delivery_notes), ctx);
  assertNotIncludes(noNotes.text, "Delivery notes");
  assertIncludes(render("out_for_delivery", payloadFor("out_for_delivery"), ctx).text, "out for delivery today");
  const del = render("delivered", payloadFor("delivered"), ctx);
  for (const e of fixtures.site.eat_first) assertIncludes(del.text, `- ${e.label}: ${e.text}`);
});

Deno.test("week 1 check-in asks for ratings; credit email states amount, guests, expiry and how to book", () => {
  const w1 = render("week1_checkin", payloadFor("week1_checkin"), ctx);
  assertIncludes(w1.text, "Rate each dish from 1 to 5 in your account. One tap per dish.");
  assertIncludes(w1.text, `Rate your dishes: ${SITE_URL}/account.html`);
  const p = payloadFor("credit_unlocked");
  const cr = render("credit_unlocked", p, ctx);
  assertEquals(cr.subject, "Your $250 private dining credit is unlocked");
  for (const s of ["$250 toward a FAMESA Family Table private dinner", "Guests: 4 or more", "Use it by: July 27, 2027",
    "Limit: One per household", "To book your private dinner, email anthony@famesa.catering."]) assertIncludes(cr.text, s);
  const site = structuredClone(fixtures.site);
  site.brand.family_table_url = "https://familytable.example.test/book";
  const linked = render("credit_unlocked", p, { ...ctx, site });
  assertIncludes(linked.text, "Book a private dinner: https://familytable.example.test/book");
});

Deno.test("waitlist notice offers a spot and nothing else", () => {
  const out = render("waitlist_spot_open", payloadFor("waitlist_spot_open"), ctx);
  assertEquals(out.subject, "A spot has opened at FAMESA Ready");
  assertIncludes(out.text, `See plans and order: ${SITE_URL}/`);
  for (const f of [/discount/i, /% off/i, /bonus/i, /\bfree\b/i, /perk/i]) assert(!f.test(out.text), `no incentive wording: ${f}`);
});

Deno.test("customer-supplied text is escaped in HTML; unknown templates are refused", () => {
  const p = structuredClone(payloadFor("delivery_reminder")) as Any;
  p.name = `<img src=x onerror=alert(1)>`;
  p.address.delivery_notes = `"><script>alert(1)</script>`;
  const out = render("delivery_reminder", p, ctx);
  assertNotIncludes(out.html, "<script>");
  assertNotIncludes(out.html, "<img src=x");
  let threw = false;
  try { render("no_such_template", {}, ctx); } catch { threw = true; }
  assert(threw, "unknown template must throw");
});
