// Browser tests of the customer site against the local stack (real SQL, stubbed sign-in and card page).
// Run: npm run test:e2e     Screenshots land in tests/shots/.
process.env.TEST_DB = process.env.TEST_DB || 'famesa_e2e';
const PORT = process.env.PORT || '8790';
process.env.PORT = PORT;
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(__dirname, 'shots');
const STAFF = { email: 'anthony@famesa.catering' };
const PHONE = { width: 390, height: 844 }, DESKTOP = { width: 1280, height: 900 };
let lib, server, browser, failures = 0;
const results = [];

async function setNow(iso) { await fetch(`${BASE}/__test/now`, { method: 'POST', body: JSON.stringify({ now: iso }) }); return iso; }
async function page(viewport = PHONE) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.problems = [];
  p.on('console', (m) => { if (m.type() === 'error') p.problems.push(m.text()); });
  p.on('pageerror', (e) => p.problems.push('pageerror: ' + e.message));
  return p;
}
async function clean(p, name) {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(over <= 1, `${name}: page scrolls sideways by ${over}px`);
  assert.deepEqual(p.problems, [], `${name}: console errors`);
}
const shot = (p, name) => p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true });
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push(`ok    ${name} (${Date.now() - t} ms)`); }
  catch (e) { failures += 1; results.push(`FAIL  ${name}\n      ${String(e.message).split('\n').join('\n      ')}`); }
}
async function publishMenu(month) {
  await lib.rpc('admin_create_menu', { p_month: month }, STAFF);
  const m = await lib.rpc('admin_menu', { p_month: month }, STAFF);
  let i = 0;
  for (const d of m.menu.dishes) {
    i += 1;
    await lib.rpc('admin_save_dish', { p: { id: d.id, name: `Test dish ${i}`, description: 'Placeholder for testing only.',
      ingredients: 'test ingredient a, test ingredient b', allergens: i === 2 ? ['milk'] : [], allergens_declared: true,
      eat_first: ['d1_2', 'd2_4', 'd3_5'][i % 3], best_before_days: 5 } }, STAFF);
  }
  const r = await lib.rpc('admin_publish_menu', { p_month: month, p_publish: true }, STAFF);
  assert.equal(r.ok, true, JSON.stringify(r));
}
async function fillAddress(p, o) {
  await p.fill('#co-name', o.name); await p.fill('#co-email', o.email); await p.fill('#co-phone', o.phone || '204-555-0142');
  await p.fill('#co-line1', o.line1 || '100 Main Street'); await p.fill('#co-postal', o.postal || 'R3C 1A1');
}
let seq = 0;
async function paidViaApi(over = {}) {   // a paid customer without the browser
  seq += 1;
  const c = await lib.rpc('create_checkout', { p: Object.assign({ plan: 'weekly-ready', founding: true, name: `Filler ${seq}`, email: `filler${seq}@example.com`,
    phone: '2045550100', address_line1: `${seq} Filler Road`, city: 'Winnipeg', postal_code: 'R2M 1A1', allergen_flags: [] }, over) });
  assert.equal(c.ok, true, JSON.stringify(c));
  const r = await lib.rpc('confirm_payment', { p_token: c.checkout.token, p_gateway: 'test_card', p_ref: 'fill_' + seq, p_amount_cents: c.checkout.total_cents }, { role: 'service_role' });
  assert.equal(r.ok, true, JSON.stringify(r));
}

(async () => {
  execFileSync('node', [path.join(__dirname, 'db-reset.js')], { stdio: 'inherit', env: process.env });
  lib = require('./lib');
  server = spawn('node', [path.join(__dirname, 'dev-server.js')], { env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => server.stdout.on('data', res));
  browser = await chromium.launch();
  await setNow('2026-12-10T18:00:00Z');

  await step('before a payment gateway is chosen: offer shows, checkout is closed, waitlist offered', async () => {
    const p = await page();
    await p.goto(BASE + '/');
    await p.waitForSelector('.offer-ends strong');
    assert.match(await p.textContent('.offer-ends'), /Ends December 27, 2026.*when all 24 spots are taken/);
    const body = await p.textContent('body');
    assert.doesNotMatch(body, /spots? left|\d+ of 24/i);   // how many spots are left is never shown to visitors
    assert.match(body, /Coming January 2027/);
    assert.doesNotMatch(body, /January 5/);           // operational date stays out of the teaser pages
    await p.goto(BASE + '/checkout.html');
    await p.waitForSelector('#step h1');
    assert.match(await p.textContent('#step h1'), /Ordering opens shortly/);
    await clean(p, 'closed checkout');
    await p.context().close();
  });

  await step('January 2027 menu is announced: eight named dishes on the menu page, no picking yet', async () => {
    const p = await page();
    await p.goto(BASE + '/menu.html');
    await p.waitForSelector('.dish');
    assert.equal(await p.locator('.dish').count(), 8);
    const t = await p.textContent('#main');
    for (const n of ['Coconut Chickpea Curry', 'Macaroni with Lentil & Mushroom Ragu', 'BBQ Pulled Pork', 'Miso Salmon', 'Red Wine Braised Beef', 'Chicken & Gnocchi', 'Vegetable Chicken Meatballs', 'Pesto Penne']) assert.ok(t.includes(n), n);
    assert.equal(await p.locator('.stepper').count(), 0);
    assert.doesNotMatch(t, /Contains: /);     // no allergen claims until Anthony declares them
    await shot(p, 'menu-january-announced');
    await clean(p, 'announced menu');
    // Published with names alone: dishes show, with no ingredient line and no allergen claim.
    assert.equal((await lib.rpc('admin_publish_menu', { p_month: '2027-01-01', p_publish: true }, STAFF)).ok, true);
    await p.goto(BASE + '/menu.html');
    await p.waitForSelector('.dish .contains');
    const pt = await p.textContent('#main');
    assert.equal(await p.locator('.dish').count(), 8);
    assert.equal(await p.locator('.dish .contains', { hasText: 'Allergens: not listed for this dish. If you have a food allergy, ask us before you order.' }).count(), 8);
    assert.doesNotMatch(pt, /Contains: |Ingredients:/);
    await shot(p, 'menu-january-published-names-only');
    await clean(p, 'menu published with names only');
    await lib.sql(`update menus set status = 'announced', published_at = null where month = '2027-01-01'`);
    await p.context().close();
  });

  await lib.setSetting('payment', { gateway: 'test_card' });

  for (const [vp, label] of [[PHONE, 'phone'], [DESKTOP, 'desktop']]) {
    await step(`every public page renders cleanly (${label})`, async () => {
      const p = await page(vp);
      for (const f of ['index.html', 'menu.html', 'how-it-works.html', 'guides.html', 'waitlist.html', 'checkout.html', 'account.html', 'privacy.html', 'no-such-page']) {
        p.problems.length = 0;
        const res = await p.goto(BASE + '/' + f);
        if (f !== 'no-such-page') assert.equal(res.status(), 200, f);
        await p.waitForLoadState('networkidle');
        assert.equal(await p.locator('.skeleton').count(), 0, f + ': still showing a loading placeholder');
        if (f === 'no-such-page') p.problems.length = 0;   // the 404 status itself is logged by the browser
        await clean(p, `${f} ${label}`);
        await shot(p, `${label}-${f.replace('.html', '')}`);
      }
      await p.context().close();
    });
  }

  await step('#1 phone: Founding 24 checkout in 3 steps to a paid confirmation for exactly $640', async () => {
    const p = await page();
    const t0 = Date.now();
    await p.goto(BASE + '/');
    await p.click('#order-btn');
    await p.waitForSelector('input[name=plan]');
    assert.equal(await p.isChecked('input[name=plan][value="weekly-ready|1"]'), true, 'Founding 24 is preselected from the offer page');
    assert.doesNotMatch(await p.textContent('#step'), /spots? left|\d+ of 24/i);
    assert.equal(await p.locator('#progress li').count(), 3);
    await shot(p, 'checkout-1-plan');
    await p.click('#pick-next');
    await fillAddress(p, { name: 'Maria Santos', email: 'maria@example.com' });
    assert.match(await p.textContent('#step'), /Tuesday, January 5, 2027/);
    await shot(p, 'checkout-2-address');
    await p.click('#co-submit');
    await p.waitForSelector('#pay');
    const review = await p.textContent('#step');
    assert.match(review, /Total today\s*\$640 CAD/);
    assert.match(review, /Free for your first month/);
    assert.match(review, /First Week Replacement Guarantee/);
    assert.match(review, /What happens next/);
    assert.match(await p.textContent('#pay'), /Pay \$640/);
    await shot(p, 'checkout-3-pay');
    await p.click('#pay');
    await p.waitForSelector('text=Payment confirmed');
    const done = await p.textContent('#step');
    assert.match(done, /Founding 24 member #1/);
    assert.match(done, /Total paid\s*\$640 CAD/);
    assert.match(done, /guides arrive by email within 24 hours/);
    const secs = (Date.now() - t0) / 1000;
    assert.ok(secs < 180, `took ${secs}s`);
    await shot(p, 'checkout-4-confirmation');
    await clean(p, 'checkout');
    const pay = await lib.sql(`select amount_cents, status from payments`);
    assert.deepEqual(pay, [{ amount_cents: 64000, status: 'paid' }]);
    const mail = (await lib.sql(`select template from email_outbox order by created_at`)).map((r) => r.template);
    assert.ok(mail.includes('payment_confirmation') && mail.includes('guides'), 'confirmation and guides emails queued: ' + mail);
    await p.goto(BASE + '/');
    await p.waitForSelector('.offer-ends strong');
    assert.doesNotMatch(await p.textContent('body'), /spots? left|\d+ of 24/i);   // a sale does not change what visitors see
    assert.equal((await lib.rpc('admin_dashboard', {}, STAFF)).founding.spots_left, 23);
    await p.context().close();
  });

  await step('#2 an abandoned checkout never takes a spot', async () => {
    const p = await page();
    await p.goto(BASE + '/checkout.html?plan=weekly-ready&founding=1');
    await p.waitForSelector('input[name=plan]');
    await p.click('#pick-next');
    await fillAddress(p, { name: 'Abandon Cart', email: 'abandon@example.com', line1: '5 Leaving Lane' });
    await p.click('#co-submit');
    await p.waitForSelector('#pay');
    await p.goto(BASE + '/');
    await p.waitForSelector('.offer-ends strong');
    assert.equal((await lib.rpc('admin_dashboard', {}, STAFF)).founding.spots_left, 23);
    await lib.sql(`update checkouts set status = 'cancelled' where status = 'open'`);
    await p.context().close();
  });

  await step('a Manitoba postal code outside Winnipeg goes straight through, with an optional town, and is marked out of town', async () => {
    const p = await page();
    await p.goto(BASE + '/checkout.html?plan=essential');
    await p.waitForSelector('input[name=plan]');
    await p.click('#pick-next');
    await fillAddress(p, { name: 'Steinbach Buyer', email: 'steinbach@example.com', postal: 'R5G 1A1' });
    await p.locator('#co-postal').blur();
    await p.waitForSelector('#co-town');
    await p.fill('#co-town', 'Steinbach');
    await p.fill('#co-notes', 'Side door');
    await shot(p, 'checkout-out-of-town');
    await p.click('#co-submit');
    await p.waitForFunction(() => !document.querySelector('#co-town'));
    let row = (await lib.sql(`select contact->>'delivery_notes' n from checkouts where email = 'steinbach@example.com'`))[0];
    assert.equal(row.n, '[Out of town: Steinbach] Side door');
    await p.context().close();
    // The town is optional: nothing blocks the order without it.
    const q = await page();
    await q.goto(BASE + '/checkout.html?plan=essential');
    await q.waitForSelector('input[name=plan]');
    await q.click('#pick-next');
    await fillAddress(q, { name: 'Selkirk Buyer', email: 'selkirk@example.com', postal: 'R1A 1A1' });
    await q.click('#co-submit');
    await q.waitForFunction(() => !document.querySelector('#co-postal'));
    row = (await lib.sql(`select contact->>'delivery_notes' n from checkouts where email = 'selkirk@example.com'`))[0];
    assert.equal(row.n, '[Out of town]');
    await lib.sql(`update checkouts set status = 'cancelled' where status = 'open'`);
    await q.context().close();
  });

  await step('out-of-area address is turned away at entry with a waitlist offer; the waitlist needs the emailed link before it gives a position', async () => {
    const p = await page();
    await p.goto(BASE + '/checkout.html?plan=essential');
    await p.waitForSelector('input[name=plan]');
    await p.click('#pick-next');
    await fillAddress(p, { name: 'Brandon Buyer', email: 'brandon@example.com', postal: 'R7A 1A1' });
    await p.locator('#co-postal').blur();
    await p.waitForSelector('#area-note a');
    assert.match(await p.textContent('#area-note'), /We deliver across Manitoba, except Brandon/);
    await p.click('#co-submit');
    assert.equal(await p.locator('#pay').count(), 0, 'cannot reach payment');
    await shot(p, 'checkout-out-of-area');
    await p.click('#area-note a');
    await p.waitForSelector('#wl-form');
    await p.fill('#wl-name', 'Brandon Buyer'); await p.fill('#wl-email', 'brandon@example.com');
    await p.click('button[type=submit]');
    await p.waitForSelector('text=/We sent a link to brandon@example.com/');
    assert.equal(await p.textContent('#wl-title'), 'Check your email.');
    assert.equal(await p.isVisible('#wl-form'), false);
    await shot(p, 'waitlist-check-email');
    // Stored, but not on the list yet.
    let row = (await lib.sql(`select status, verified_at, reason from waitlist where email = 'brandon@example.com'`))[0];
    assert.deepEqual([row.status, row.verified_at, row.reason], ['unverified', null, 'out_of_area']);
    assert.equal((await lib.rpc('admin_dashboard', {}, STAFF)).waitlist, 0);
    // The link in the email brings them back and confirms the address.
    const mail = (await (await fetch(`${BASE}/__test/mail`)).json()).filter((m) => m.to === 'brandon@example.com');
    assert.equal(mail.length, 1);
    assert.match(mail[0].link, /\/waitlist\.html\?confirm=[0-9a-f]{64}$/);
    await p.goto(mail[0].link);
    await p.waitForSelector('text=/You are #1 on the waitlist/');
    assert.equal(await p.textContent('#wl-title'), 'Your email is confirmed.');
    assert.equal(await p.isVisible('#wl-form'), false);
    assert.ok(!p.url().includes('confirm='), 'the token is taken out of the address bar');
    row = (await lib.sql(`select status, verified_at from waitlist where email = 'brandon@example.com'`))[0];
    assert.equal(row.status, 'waiting'); assert.ok(row.verified_at);
    assert.equal((await lib.rpc('admin_dashboard', {}, STAFF)).waitlist, 1);
    await shot(p, 'waitlist-position');
    // Opening the same link again is harmless.
    await p.goto(mail[0].link);
    await p.waitForSelector('text=/You are #1 on the waitlist/');
    await clean(p, 'waitlist');
    await p.context().close();
  });

  await step('waitlist: a dead link offers the form again; email trouble and a filled hidden field are handled', async () => {
    const p = await page();
    await p.goto(BASE + '/waitlist.html?confirm=' + 'a'.repeat(64));
    await p.waitForSelector('text=/That link did not work/');
    assert.equal(await p.isVisible('#wl-form'), true);
    const trap = await p.locator('#wl-hp').boundingBox();
    assert.ok(trap.x + trap.width < 0, 'the trap field is off screen, so people never see or fill it');
    assert.equal(await p.getAttribute('#wl-hp', 'tabindex'), '-1');
    await shot(p, 'waitlist-dead-link');
    // The email service is down: the visitor is told, and nothing is stored.
    await fetch(`${BASE}/__test/mailer`, { method: 'POST', body: JSON.stringify({ down: true }) });
    await p.fill('#wl-name', 'Dana Down'); await p.fill('#wl-email', 'dana@example.com');
    await p.click('button[type=submit]');
    await p.waitForSelector('#msg .form-msg');
    assert.match(await p.textContent('#msg'), /could not send the confirmation email/);
    assert.match(await p.textContent('#msg'), /anthony@famesa\.catering/);
    assert.equal((await lib.sql(`select count(*)::int c from waitlist where email = 'dana@example.com'`))[0].c, 0);
    p.problems.length = 0;   // the browser logs the 503 it was sent; that is the point of this check
    await fetch(`${BASE}/__test/mailer`, { method: 'POST', body: JSON.stringify({ down: false }) });
    // Back up: the same form now works.
    await p.click('button[type=submit]');
    await p.waitForSelector('text=/We sent a link to dana@example.com/');
    assert.equal((await lib.sql(`select status from waitlist where email = 'dana@example.com'`))[0].status, 'unverified');
    // A script that fills the hidden field gets a normal-looking reply and nothing is stored or sent.
    const before = (await (await fetch(`${BASE}/__test/mail`)).json()).length;
    const r = await (await fetch(`${BASE}/functions/v1/waitlist`, { method: 'POST', body: JSON.stringify({ name: 'Bot Bot', email: 'bot@example.com', hp: 'x' }) })).json();
    assert.deepEqual(r, { ok: true, state: 'check_email' });
    assert.equal((await lib.sql(`select count(*)::int c from waitlist where email = 'bot@example.com'`))[0].c, 0);
    assert.equal((await (await fetch(`${BASE}/__test/mail`)).json()).length, before);
    await clean(p, 'waitlist errors');
    await p.context().close();
  });

  await step('with a published menu: live counter, pick exactly 8, allergy flag, then pay', async () => {
    await publishMenu('2027-01-01');
    const p = await page();
    await p.goto(BASE + '/menu.html');
    await p.waitForSelector('.dish');
    assert.equal(await p.locator('.dish').count(), 8);
    assert.match(await p.textContent('body'), /Contains: Milk/i);
    await shot(p, 'menu-published');
    await p.goto(BASE + '/checkout.html?plan=weekly-ready&founding=1');
    await p.waitForSelector('.dish .stepper');
    assert.equal(await p.isDisabled('#pick-next'), true, 'cannot continue before picking');
    const plus = p.locator('.dish .stepper button:last-child');
    for (let i = 0; i < 6; i++) await plus.nth(i).click();
    assert.match(await p.textContent('#pick-count'), /6 of 8 picked/);
    await shot(p, 'checkout-picks-6-of-8');
    await plus.nth(0).click(); await plus.nth(1).click();
    assert.match(await p.textContent('#pick-count'), /8 of 8 picked/);
    assert.equal(await plus.nth(3).isDisabled(), true, 'cannot pick a ninth meal');
    await p.click('#pick-next');
    await fillAddress(p, { name: 'Dana Picks', email: 'dana@example.com', line1: '8 Picker Place' });
    await p.check('input[name=allergen][value=milk]');
    await p.waitForSelector('#allergy-note .callout');
    assert.match(await p.textContent('#allergy-note'), /Test dish 2/);
    await p.click('#co-submit');
    await p.waitForSelector('#pay');
    assert.match(await p.textContent('#step'), /2 x Test dish 1/);
    await p.click('#pay');
    await p.waitForSelector('text=Payment confirmed');
    assert.match(await p.textContent('#step'), /member #2/);
    await clean(p, 'checkout with menu');
    await p.context().close();
  });

  await step('account: sign in by code, picks, countdown, credit tracker, payment history', async () => {
    await setNow('2026-12-30T18:00:00Z');   // Wednesday: order window for Tuesday Jan 5 is open
    const p = await page();
    await p.goto(BASE + '/account.html');
    await p.fill('#si-email', 'maria@example.com');
    await p.click('#si-send');
    await p.fill('#si-code', '000000'); await p.click('#si-verify');
    await p.waitForSelector('#si-code-error:not(:empty)');
    p.problems.length = 0;   // the rejected code logs a 403 by design
    await p.fill('#si-code', '123456'); await p.click('#si-verify');
    await p.waitForSelector('#next');
    const acct = await p.textContent('#account');
    assert.match(acct, /Hello, Maria/);
    assert.match(acct, /Tuesday, January 5, 2027/);
    assert.match(acct, /Order window closes in/);
    assert.match(acct, /0 of 4 weeks complete/);
    assert.match(acct, /\$250/);
    assert.match(acct, /\$640/);
    assert.match(acct, /Founding 24 #1/);
    assert.equal(await p.locator('#repeat').count(), 0, 'nothing to repeat in week one');
    const plus = p.locator('#picker .stepper button:last-child');
    for (let i = 0; i < 8; i++) await plus.nth(i).click();
    assert.match(await p.textContent('#pick-count'), /8 of 8 picked/);
    await shot(p, 'account-picking');
    await p.click('#pick-save');
    await p.waitForSelector('.form-msg--ok');
    assert.match(await p.textContent('#next'), /1 x Test dish 1/);
    await shot(p, 'account-picks-saved');
    await clean(p, 'account');
    // Saturday: the window has closed, picks are locked.
    await setNow('2027-01-02T18:00:00Z');
    await p.reload(); await p.waitForSelector('#next');
    assert.match(await p.textContent('#next'), /Picks are locked/);
    assert.equal(await p.locator('#picker').count(), 0);
    await p.context().close();
  });

  await step('account: one-tap "repeat my last week", ratings, and reporting a disliked meal', async () => {
    await lib.sql(`update orders set status = 'delivered', delivered_at = now() where delivery_date = '2027-01-05'`);
    await setNow('2027-01-06T18:00:00Z');   // Wednesday of week 2
    const p = await page();
    await p.goto(BASE + '/account.html');
    await p.fill('#si-email', 'maria@example.com'); await p.click('#si-send');
    await p.fill('#si-code', '123456'); await p.click('#si-verify');
    await p.waitForSelector('#repeat');
    assert.match(await p.textContent('#next'), /Tuesday, January 12, 2027/);
    assert.match(await p.textContent('#credit'), /1 of 4 weeks complete/);
    await p.click('#repeat');
    await p.waitForSelector('.form-msg--ok');
    assert.match(await p.textContent('#next'), /1 x Test dish 8/);
    const o = await lib.sql(`select picks_source from orders where delivery_date = '2027-01-12' and customer_id = (select id from customers where email = 'maria@example.com')`);
    assert.equal(o[0].picks_source, 'repeat');
    await p.locator('.stars button').nth(4).click();
    await p.waitForFunction(() => document.querySelectorAll('.stars')[0].querySelectorAll('button.on').length === 5);
    await p.locator('text=I did not like this meal').first().click();
    await p.locator('details textarea').first().fill('Too salty for me.');
    await p.locator('details .btn--small').first().click();
    await p.waitForSelector('text=Reported. We will be in touch');
    assert.equal((await lib.sql(`select count(*)::int n from dish_ratings`))[0].n, 1);
    assert.equal((await lib.sql(`select count(*)::int n from guarantee_claims`))[0].n, 1);
    await shot(p, 'account-week-2');
    await clean(p, 'account week 2');
    await p.context().close();
  });

  await step('#9 credit unlocks after four paid weeks and shows a booking link and expiry', async () => {
    await lib.sql(`update orders set status = 'delivered', delivered_at = now() where delivery_date <= '2027-01-26'`);
    await setNow('2027-01-27T18:00:00Z');
    await lib.rpc('run_scheduled_tasks', {}, { role: 'service_role', now: '2027-01-27T18:00:00Z' });
    const p = await page();
    await p.goto(BASE + '/account.html');
    await p.fill('#si-email', 'maria@example.com'); await p.click('#si-send');
    await p.fill('#si-code', '123456'); await p.click('#si-verify');
    await p.waitForSelector('#credit');
    const c = await p.textContent('#credit');
    assert.match(c, /Unlocked/); assert.match(c, /Use it by July 27, 2027/); assert.match(c, /Book a private dinner/);
    await shot(p, 'account-credit-unlocked');
    await clean(p, 'account credit');
    await p.context().close();
  });

  await step('#2 #3 the 25th buyer cannot get Founding 24 and is offered the waitlist', async () => {
    await setNow('2026-12-11T18:00:00Z');
    await lib.sql(`update menus set status = 'draft'`);   // back to pre-menu sign-up for the fillers
    const have = (await lib.sql(`select count(*)::int n from subscriptions where is_founding`))[0].n;
    for (let i = have; i < 24; i++) await paidViaApi();
    const p = await page();
    await p.goto(BASE + '/');
    await p.waitForSelector('.offer-ends strong');
    assert.match(await p.textContent('.offer-ends'), /Founding 24 is closed.*All 24 spots are taken/);
    await shot(p, 'home-founding-full');
    await p.goto(BASE + '/checkout.html?plan=weekly-ready&founding=1');
    await p.waitForSelector('#step h1');
    assert.equal(await p.locator('input[name=plan][value="weekly-ready|1"]').count(), 0, 'no Founding 24 option');
    assert.match(await p.textContent('#step'), /waitlist/i);
    assert.equal(await p.locator('#pay').count(), 0);
    await shot(p, 'checkout-full');
    await clean(p, '25th buyer');
    await p.context().close();
  });

  await step('before any back end is connected (empty config.js) the uploaded folder works as a coming-soon site', async () => {
    const p = await page();
    await p.route('**/assets/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.FAMESA_CONFIG = { SUPABASE_URL: "", SUPABASE_KEY: "" };' }));
    let calls = 0; p.on('request', (q) => { if (/\/rest\/v1\/|\/auth\/v1\//.test(q.url())) calls += 1; });
    await p.goto(BASE + '/'); await p.waitForSelector('.offer-ends strong');
    assert.doesNotMatch(await p.textContent('body'), /spots? left|\d+ of 24/i);
    assert.match(await p.textContent('#main'), /Founding 24/);
    assert.match(await p.textContent('#main'), /\$640/);
    await p.goto(BASE + '/menu.html'); await p.waitForSelector('.dish');
    assert.ok((await p.textContent('#main')).includes('Miso Salmon'));
    await p.goto(BASE + '/checkout.html'); await p.waitForSelector('#step h1');
    assert.match(await p.textContent('#step'), /Ordering opens shortly/);
    await p.goto(BASE + '/waitlist.html'); await p.waitForSelector('#wl-done a');
    assert.equal(await p.isVisible('#wl-form'), false);
    for (const f of ['how-it-works.html', 'guides.html', 'account.html', 'privacy.html']) { await p.goto(BASE + '/' + f); await p.waitForLoadState('networkidle'); assert.equal(await p.locator('.skeleton').count(), 0, f); assert.equal(await p.locator('.callout--warn').count(), 0, f + ' shows an error'); }
    assert.equal(calls, 0, 'no back-end calls are attempted');
    await clean(p, 'offline site');
    await p.context().close();
  });

  await step('#12 none of the banned wording appears in the site or email templates', async () => {
    const out = execFileSync('node', [path.join(__dirname, 'wording.js')], { encoding: 'utf8' });
    assert.match(out, /0 problems/);
  });

  console.log('\n' + results.join('\n'));
  console.log(failures ? `\n${failures} failed` : '\nall passed');
})().catch((e) => { console.error(e); failures += 1; }).finally(async () => {
  if (browser) await browser.close();
  if (server) server.kill();
  if (lib) await lib.close();
  process.exit(failures ? 1 : 0);
});
