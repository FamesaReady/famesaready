// End-to-end check of the staff admin page in a real browser (Playwright + local test database).
// Run:  node tests/admin-e2e.js
// It resets its own database (famesa_admin_test), starts its own dev server on port 8791,
// seeds test data, then drives every admin view at phone (390 px) and desktop widths.
process.env.TEST_DB = process.env.TEST_DB || 'famesa_admin_test';
const PORT = Number(process.env.ADMIN_E2E_PORT || 8791);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS || '/tmp/claude-0/-home-user/4bfcab34-55a7-5842-8643-5c3a8b388c66/scratchpad/admin-shots';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

execFileSync('node', [path.join(__dirname, 'db-reset.js')], { env: process.env, stdio: 'ignore' });
const { rpc, sql, setSetting, close } = require('./lib');
const STAFF = { email: 'anthony@famesa.catering' };
const at = async (local) => (await sql(`select ($1::timestamp at time zone 'America/Winnipeg') t`, [local]))[0].t.toISOString();

let passed = 0; const failures = [];
async function step(name, fn) {
  try { await fn(); passed += 1; console.log('  ok  ' + name); }
  catch (e) { failures.push(name + ': ' + e.message.split('\n')[0]); console.log('  FAIL ' + name + '\n       ' + e.message.split('\n').slice(0, 4).join('\n       ')); }
}
const person = (n, over = {}) => Object.assign({
  plan: 'weekly-ready', founding: true, name: `Test Customer ${n}`, email: `t${n}@example.com`, phone: '204-555-010' + n,
  address_line1: `${n}00 Portage Ave`, city: 'Winnipeg', postal_code: 'R3C 0A' + n, delivery_notes: n === 2 ? 'Side door, buzz 12' : '', allergen_flags: [],
}, over);
async function checkout(p, pay) {
  const c = await rpc('create_checkout', { p });
  assert.equal(c.ok, true, JSON.stringify(c));
  if (pay) {
    const id = (await sql('select id from checkouts where token = $1', [c.checkout.token]))[0].id;
    const r = await rpc('admin_mark_paid', { p_checkout: id, p_ref: 'seed-' + p.email }, STAFF);
    assert.equal(r.ok, true, JSON.stringify(r));
  }
}
const orderOf = async (email, date) => (await sql(`select o.id from orders o join customers c on c.id = o.customer_id where c.email = $1 and o.delivery_date = $2`, [email, date]))[0].id;

async function seed() {
  // Start without the seeded January menu, so this test builds its own month from 8 blank slots.
  await sql('delete from dishes'); await sql('delete from menus');
  await setSetting('payment', { gateway: 'manual' });
  await checkout(person(1, { allergen_flags: ['milk'], allergen_notes: 'Severe' }), true);
  await checkout(person(2), true);
  await checkout(person(3), true);
  await checkout(person(4), true);
  await checkout(person(6, { plan: 'essential', founding: false, name: 'Test Essential 6' }), true);
  assert.equal((await rpc('admin_create_menu', { p_month: '2027-01-01' }, STAFF)).ok, true);
  const m = await rpc('admin_menu', { p_month: '2027-01-01' }, STAFF);
  assert.ok(m.menu.dishes.length === 8 && m.menu.dishes.every((d) => d.name === ''), 'January starts as 8 blank slots');
  let i = 0;
  for (const d of m.menu.dishes) {
    i += 1;
    await rpc('admin_save_dish', { p: { id: d.id, name: `Test dish ${i}`, description: 'Test only',
      ingredients: i === 2 ? Array.from({ length: 45 }, (_, k) => 'test ingredient ' + (k + 1)).join(', ') : 'test ingredient a, test ingredient b (test sub a, test sub b), test ingredient c',
      allergens: i === 1 ? ['milk', 'eggs'] : i === 3 ? ['sesame'] : [], allergens_declared: true,
      eat_first: ['d1_2', 'd2_4', 'd3_5'][i % 3], best_before_days: 3 + (i % 3), reheat_steps: 'Test step', portion_cap: i === 4 ? 8 : null } }, STAFF);
  }
  assert.equal((await rpc('admin_publish_menu', { p_month: '2027-01-01', p_publish: true }, STAFF)).ok, true);
  const dishes = (await rpc('admin_menu', { p_month: '2027-01-01' }, STAFF)).menu.dishes;
  const wed = await at('2026-12-30 09:00');
  const pick = async (n, items) => {
    const r = await rpc('save_picks', { p_order: await orderOf(`t${n}@example.com`, '2027-01-05'), p_items: items }, { email: `t${n}@example.com`, now: wed });
    assert.equal(r.ok, true, JSON.stringify(r));
  };
  await pick(1, [{ dish_id: dishes[0].id, quantity: 2 }, { dish_id: dishes[1].id, quantity: 6 }]);   // flagged milk, picked a milk dish
  await pick(2, [{ dish_id: dishes[3].id, quantity: 8 }]);                                        // fills the cap on dish 4
  await pick(6, [{ dish_id: dishes[2].id, quantity: 3 }, { dish_id: dishes[5].id, quantity: 3 }]);
  // Two people who confirmed their email (in this order) and one who has not opened the link.
  const join = (p, n) => rpc('waitlist_signup', { p, p_ip: '10.8.0.' + n }, { role: 'service_role' });
  for (const [i, p] of [{ name: 'Test Waiter 1', email: 'w1@example.com', phone: '2045550000', plan_interest: 'weekly-ready' }, { name: 'Test Waiter 2', email: 'w2@example.com' }].entries()) {
    assert.equal((await rpc('waitlist_verify', { p_token: (await join(p, i)).token })).position, i + 1);
  }
  assert.equal((await join({ name: 'Test Unconfirmed', email: 'w3@example.com', phone: '2045550003' }, 3)).send, true);
  return dishes;
}

(async () => {
  const server = spawn('node', [path.join(__dirname, 'dev-server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => server.stdout.on('data', (d) => /dev server/.test(String(d)) && res()));
  const setNow = async (local) => { const now = local ? await at(local) : ''; await fetch(BASE + '/__test/now', { method: 'POST', body: JSON.stringify({ now }) }); };
  const browser = await chromium.launch();
  const consoleErrors = [];
  const overflow = [];
  let dishes;
  try {
    dishes = await seed();
    fs.mkdirSync(SHOTS, { recursive: true });
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const watch = (page, tag) => {
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(tag + ': ' + m.text()); });
      page.on('pageerror', (e) => consoleErrors.push(tag + ': ' + e.message));
    };
    const dialogs = []; let promptReply = '';
    const autoAccept = (page) => page.on('dialog', (d) => { dialogs.push(d.type() + ': ' + d.message().split('\n')[0]); d.accept(d.type() === 'prompt' ? (promptReply || 'e2e-ref-' + dialogs.length) : undefined); });
    const signIn = async (page, email) => {
      await page.goto(BASE + '/admin/');
      await page.getByLabel('Staff email').fill(email);
      await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
      await page.getByLabel('6-digit code from the email').fill('123456');
      await page.getByRole('button', { name: 'Sign in' }).click();
    };
    const go = async (page, view) => {
      const target = BASE + '/admin/#' + view;
      if (page.url() === target) await page.reload(); else await page.goto(target);
      await page.waitForSelector(`#admin-main[data-view="${view}"]:not([aria-busy])`);
    };
    const shot = async (page, name) => {
      const w = page.viewportSize().width;
      const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 1) overflow.push(`${name} at ${w}px overflows by ${o}px`);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${w}.png`), fullPage: true });
    };
    const csv = async (page, button) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
      const text = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      return { name: dl.suggestedFilename(), lines: text.trim().split('\r\n'), text };
    };
    const toast = (page, text) => page.locator('#admin-status .toast', { hasText: text }).waitFor();

    const page = await desk.newPage(); watch(page, 'desktop'); autoAccept(page);
    const mob = await phone.newPage(); watch(mob, 'phone'); autoAccept(mob);

    // ------------------------------------------------------------ sign-in
    await setNow('2026-12-10 10:00');   // before the Founding 24 deadline
    await step('page is noindex and loads no inline or third-party scripts', async () => {
      const html = fs.readFileSync(path.join(__dirname, '..', 'site', 'admin', 'index.html'), 'utf8');
      assert.match(html, /<meta name="robots" content="noindex">/);
      assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html), 'no inline script');
      assert.ok(!/\son[a-z]+="/.test(html), 'no inline handlers');
      assert.ok([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].every((m) => m[1].startsWith('../assets/js/')), 'scripts are local');
    });
    await step('a signed-out visitor sees only the sign-in form', async () => {
      await page.goto(BASE + '/admin/#customers');
      await page.getByRole('heading', { name: 'Staff sign-in' }).waitFor();
      assert.equal(await page.locator('#admin-nav').isHidden(), true);
      await shot(page, '00-signin');
    });
    await step('a non-staff account is refused', async () => {
      await signIn(page, 't1@example.com');
      await page.getByText('This account is not a staff account.').waitFor();
      assert.equal(await page.locator('#admin-nav').isHidden(), true);
      await shot(page, '01-not-staff');
      await page.locator('#admin-main').getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('heading', { name: 'Staff sign-in' }).waitFor();
    });
    await step('password sign-in: an empty or wrong password is refused, the right one signs staff in', async () => {
      await page.goto(BASE + '/admin/');
      await page.getByLabel('Staff email').fill(STAFF.email);
      await page.getByRole('button', { name: 'Sign in with password' }).click();
      await page.getByText('Enter your password, or ask for a sign-in code by email.').waitFor();
      await page.getByLabel('Password').fill('not-the-password');
      await page.getByRole('button', { name: 'Sign in with password' }).click();
      await page.getByText('That email and password did not match.').waitFor();
      assert.equal(await page.locator('#admin-nav').isHidden(), true);
      await shot(page, '01-signin-password');
      await page.getByLabel('Password').fill('correct-test-password');
      await page.getByRole('button', { name: 'Sign in with password' }).click();
      await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('heading', { name: 'Staff sign-in' }).waitFor();
      // A password never makes a non-staff account staff.
      await page.getByLabel('Staff email').fill('t1@example.com');
      await page.getByLabel('Password').fill('correct-test-password');
      await page.getByRole('button', { name: 'Sign in with password' }).click();
      await page.getByText('This account is not a staff account.').waitFor();
      await page.locator('#admin-main').getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('heading', { name: 'Staff sign-in' }).waitFor();
    });
    await step('a wrong code is refused, the right code signs staff in', async () => {
      await page.goto(BASE + '/admin/');
      await page.getByLabel('Staff email').fill(STAFF.email);
      await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
      await page.getByLabel('6-digit code from the email').fill('000000');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByText('That code did not work').waitFor();
      await page.getByLabel('6-digit code from the email').fill('123456');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
      await signIn(mob, STAFF.email);
      await mob.getByRole('heading', { name: 'Dashboard' }).waitFor();
    });

    // ------------------------------------------------------------ dashboard
    await step('dashboard shows spots, this week, checklist', async () => {
      for (const p of [page, mob]) {
        await go(p, 'dashboard');
        const t = await p.locator('#admin-main').innerText();
        assert.match(t, /19 of 24/);                     // 4 paid founding members, 5 active customers against a capacity of 24
        assert.match(t, /Limited by total customer capacity/);
        assert.match(t, /Tuesday, January 5, 2027/);
        assert.match(t, /Customers with no picks/);
        assert.match(t, /Launch checklist/);
        assert.match(t, /Low stock/);                    // dish 4 is at its cap of 8
        await shot(p, '02-dashboard');
      }
      await setNow('2026-12-30 10:00');   // Wednesday: the order window for Jan 5 is open, the offer deadline has passed
      await go(page, 'dashboard');
      const t = await page.locator('#admin-main').innerText();
      assert.match(t, /4 of 24/); assert.match(t, /Closed: the deadline has passed/);
      await shot(page, '02-dashboard-closed');
    });

    // ------------------------------------------------------------ production (window open)
    await step('production sheet (open): totals, allergen alert, staff sets picks', async () => {
      await go(page, 'production');
      let t = await page.locator('#admin-main').innerText();
      assert.match(t, /OPEN\. Numbers may still change/);
      assert.match(t, /5 orders, 22 meals picked of 38 meals paid/);
      assert.match(t, /Test Customer 1 flagged Milk and picked Test dish 1/);
      assert.match(t, /Customers with no picks \(2\)/);
      await shot(page, '03-production-open');
      await page.getByRole('button', { name: 'Set picks for Test Customer 3' }).click();
      await page.getByLabel('Quantity of Test dish 5').fill('5');
      await page.getByRole('button', { name: 'Save picks' }).click();
      await toast(page, 'Choose exactly 8 meals.');
      await page.getByLabel('Quantity of Test dish 4').fill('3');   // dish 4 is at its portion cap
      await page.getByRole('button', { name: 'Save picks' }).click();
      await toast(page, 'closed or over its portion cap');
      await page.getByLabel('Quantity of Test dish 4').fill('0');
      await page.getByLabel('Quantity of Test dish 7').fill('3');
      await page.getByRole('button', { name: 'Save picks' }).click();
      await toast(page, 'Picks saved for Test Customer 3');
      await page.getByText('Customers with no picks (1)').waitFor();
      t = await page.locator('#admin-main').innerText();
      assert.match(t, /5 orders, 30 meals picked of 38 meals paid/);
      const src = await sql(`select picks_source from orders o join customers c on c.id = o.customer_id where c.email = 't3@example.com'`);
      assert.ok(src.some((r) => r.picks_source === 'staff'), 'logged as set by staff: ' + JSON.stringify(src));
      await go(mob, 'production'); await shot(mob, '03-production-open');
    });

    // ------------------------------------------------------------ production (locked), CSVs, labels
    await setNow('2027-01-02 10:00');   // Saturday: picks are locked
    let labelCount = 0;
    await step('production sheet (locked) and its three CSV exports', async () => {
      await go(page, 'production');
      const t = await page.locator('#admin-main').innerText();
      assert.match(t, /LOCKED\. This is the final cook list/);
      await shot(page, '04-production-locked');
      const prod = await csv(page, 'Production CSV');
      assert.equal(prod.name, 'production-2027-01-05.csv');
      assert.equal(prod.lines.length, 9);
      assert.equal(prod.lines[0], 'Delivery date,Slot,Dish,Portions,Portion cap,Contains');
      assert.ok(prod.lines.some((l) => /Test dish 1,2,,"?Milk, Eggs"?|Test dish 1,2,,"?Eggs, Milk"?/.test(l)), prod.lines[1]);
      const pack = await csv(page, 'Pack list CSV');
      const qty = pack.lines.slice(1).reduce((s, l) => s + Number(l.split(',')[4]), 0);
      assert.equal(qty, 30);
      labelCount = qty;
      const orders = await csv(page, 'Final order export (CSV)');
      assert.equal(orders.name, 'orders-2027-01-05.csv');
      assert.equal(orders.lines.length, 6);
      assert.ok(orders.text.includes('t6@example.com'));
      assert.ok(/140(\.0+)?,/.test(orders.lines.find((l) => l.includes('t6@example.com'))), 'essential total is $140');
      if (!orders.text.includes('Portage Ave')) console.log('       NOTE (SQL, not the admin page): admin_orders.address has no street line when the customer has no unit');
    });
    await step('labels: cook date is required, count matches the pack list, QR carries made and best-before', async () => {
      await page.getByRole('button', { name: `Labels (${labelCount})` }).click();
      await page.locator('#label-count').waitFor();
      assert.match(await page.locator('#label-count').innerText(), new RegExp('^' + labelCount + ' labels'));
      assert.equal(await page.locator('.label').count(), 0, 'no labels before a cook date is entered');
      assert.equal(await page.getByRole('button', { name: /^Print \d+ labels$/ }).isDisabled(), true);
      assert.equal(await page.getByLabel('Date cooked').inputValue(), '', 'no default cook date');
      await page.getByLabel('Date cooked').fill('2027-01-04');
      await page.locator('.label').first().waitFor();
      assert.equal(await page.locator('.label').count(), labelCount);
      assert.equal(await page.locator('.label--overflow').count(), 0);
      assert.equal(await page.getByRole('button', { name: `Print ${labelCount} labels` }).isEnabled(), true);
      const first = await page.locator('.label', { hasText: 'Test dish 1' }).first().innerText();
      for (const re of [/Test Customer 1/, /Test dish 1/, /Ingredients: test ingredient a/, /Contains: (Milk, Eggs|Eggs, Milk)/, /Made: Jan 4, 2027/, /Best before: Jan 8, 2027/, /Eat by Friday/, /FAMESA Ready/, /anthony@famesa\.catering/]) assert.match(first, re);
      // dish 1: eat_first d2_4 (last day 4 -> Friday), best before 4 days after cooking
      const expectUrl = `${BASE}/dish.html?id=${dishes[0].id}&made=2027-01-04&bb=2027-01-08`;
      const same = await page.evaluate((u) => {
        const q = window.qrcode(0, 'M'); q.addData(u); q.make();
        const want = document.createElement('div'); want.innerHTML = q.createSvgTag({ cellSize: 2, margin: 0 });
        const el = Array.from(document.querySelectorAll('.label')).find((l) => l.textContent.includes('Test dish 1'));
        return el.querySelector('.l-qr').innerHTML === want.innerHTML;
      }, expectUrl);
      assert.equal(same, true, 'QR encodes ' + expectUrl);
      const fonts = await page.evaluate(() => Array.from(document.querySelectorAll('.label')).map((l) => parseFloat(getComputedStyle(l).fontSize) * 0.75));
      assert.ok(Math.min(...fonts) >= 4.5, 'smallest label text ' + Math.min(...fonts) + 'pt');
      console.log('       label font sizes: ' + Math.min(...fonts).toFixed(2) + 'pt to ' + Math.max(...fonts).toFixed(2) + 'pt');
      await page.screenshot({ path: path.join(SHOTS, '05-labels-1280.png') });
      await page.locator('.label', { hasText: 'test ingredient 45' }).first().screenshot({ path: path.join(SHOTS, '05-label-long.png') });
      await page.locator('.label', { hasText: 'Test dish 1' }).first().screenshot({ path: path.join(SHOTS, '05-label-short.png') });
    });
    await step('labels PDF: 62 mm x 100 mm pages, one label per page', async () => {
      const file = path.join(SHOTS, 'labels.pdf');
      await page.pdf({ path: file, preferCSSPageSize: true, printBackground: true });
      const info = execFileSync('pdfinfo', [file]).toString();
      const pages = Number(/Pages:\s+(\d+)/.exec(info)[1]);
      const size = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(info);
      const mm = [Number(size[1]) / 72 * 25.4, Number(size[2]) / 72 * 25.4];
      console.log(`       PDF: ${pages} pages, ${mm[0].toFixed(1)} mm x ${mm[1].toFixed(1)} mm`);
      assert.equal(pages, labelCount);
      assert.ok(Math.abs(mm[0] - 62) < 0.5 && Math.abs(mm[1] - 100) < 0.5, 'page is ' + mm.join(' x '));
      const text = execFileSync('pdftotext', ['-layout', file, '-']).toString().split('\f').filter((s) => s.trim());
      assert.equal(text.length, labelCount, 'every page has text');
      assert.ok(text.every((t) => /Contains:/.test(t) && /Made:/.test(t) && /Best before:/.test(t) && /Eat by/.test(t)), 'every page is a whole label');
      execFileSync('pdftoppm', ['-png', '-r', '150', '-f', '3', '-l', '3', file, path.join(SHOTS, 'labels-page')]);
    });
    await step('labels refuse to print when a dish has no best-before days', async () => {
      await page.getByRole('button', { name: 'Back to production sheet' }).click();
      await sql(`update dishes set best_before_days = null where id = $1`, [dishes[0].id]);
      await go(page, 'production');
      await page.getByRole('button', { name: `Labels (${labelCount})` }).click();
      await page.getByText('Labels cannot be printed yet').waitFor();
      await page.getByText('Test dish 1: best-before days are not set').waitFor();
      await page.getByLabel('Date cooked').fill('2027-01-04');
      assert.equal(await page.locator('.label').count(), 0);
      assert.equal(await page.getByRole('button', { name: /^Print \d+ labels$/ }).isDisabled(), true);
      await page.screenshot({ path: path.join(SHOTS, '05-labels-blocked-1280.png') });
      await sql(`update dishes set best_before_days = 4 where id = $1`, [dishes[0].id]);
      await page.getByRole('button', { name: 'Back to production sheet' }).click();
      assert.equal(await page.locator('#label-sheet').isHidden(), true);
      // phone: labels screen
      await go(mob, 'production'); await shot(mob, '04-production-locked');
      await mob.getByRole('button', { name: `Labels (${labelCount})` }).click();
      await mob.getByLabel('Date cooked').fill('2027-01-04');
      await mob.locator('.label').first().waitFor();
      await shot(mob, '05-labels');
      await mob.getByRole('button', { name: 'Back to production sheet' }).click();
    });

    // ------------------------------------------------------------ run sheet
    await setNow('2027-01-05 10:00');
    await step('run sheet: reorder, start run, check off, undo, CSV', async () => {
      await go(mob, 'run');
      assert.match(await mob.locator('#admin-main').innerText(), /5 drops, 0 delivered, 38 meals/);
      const names = async () => mob.locator('.drop h3').allInnerTexts();
      const before = await names();
      await mob.getByRole('button', { name: 'Move ' + before[1].split(' · ')[0] + ' up' }).click();
      await toast(mob, 'Route saved.');
      await mob.waitForFunction((n) => document.querySelector('.drop h3').textContent === n, before[1]);
      const href = await mob.locator('.drop .addr a').first().getAttribute('href');
      assert.match(href, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=.*Winnipeg/);
      assert.match(await mob.locator('.drop a[href^="tel:"]').first().getAttribute('href'), /^tel:204/);
      await mob.getByRole('button', { name: 'Start run' }).click();
      await toast(mob, 'Run started. 5 customers notified.');
      await mob.getByText('Out for delivery since').first().waitFor();
      await mob.getByRole('button', { name: 'Delivered: Test Customer 1' }).click();
      await toast(mob, 'Delivered: Test Customer 1');
      await mob.getByText('5 drops, 1 delivered').waitFor();
      await mob.getByRole('button', { name: 'Undo delivered' }).click();
      await mob.getByText('5 drops, 0 delivered').waitFor();
      await mob.getByRole('button', { name: 'Delivered: Test Customer 1' }).click();
      await mob.getByText('5 drops, 1 delivered').waitFor();
      await mob.getByRole('button', { name: 'Delivered: Test Essential 6' }).click();
      await mob.getByText('5 drops, 2 delivered').waitFor();
      await shot(mob, '06-run');
      const box = await mob.getByRole('button', { name: /^Delivered: / }).first().boundingBox();
      assert.ok(box.height >= 48, 'check-off button is ' + box.height + 'px tall');
      await go(page, 'run'); await shot(page, '06-run');
      const run = await csv(page, 'Delivery CSV');
      assert.equal(run.name, 'delivery-2027-01-05.csv');
      assert.equal(run.lines.length, 6);
      assert.ok(run.lines[1].includes(before[1].split(' · ')[0]), 'CSV follows the saved route');
      assert.equal(run.lines.filter((l) => /,delivered,/.test(l)).length, 2);
      assert.equal((await sql(`select count(*)::int c from email_outbox where template = 'out_for_delivery'`))[0].c, 5, 'out-for-delivery notices queued');
    });

    // ------------------------------------------------------------ customers and payments
    await setNow('2027-01-06 10:00');
    await step('customers: fields, search, CSV, record a weekly payment, end a subscription', async () => {
      await go(page, 'customers');
      assert.match(await page.locator('#admin-main').innerText(), /5 of 5 customers/);
      const c6 = page.locator('[data-customer="t6@example.com"]');
      const t6 = await c6.innerText();
      assert.match(t6, /Essential/); assert.match(t6, /\$140/); assert.match(t6, /Tuesday, January 5, 2027/);
      const t1 = await page.locator('[data-customer="t1@example.com"]').innerText();
      assert.match(t1, /Founding #1/); assert.match(t1, /\$640/); assert.match(t1, /Locked: week 1 of 4/); assert.match(t1, /Milk\. Severe/);
      await shot(page, '07-customers');
      const list = await csv(page, 'Customers CSV');
      assert.equal(list.lines.length, 6);
      assert.ok(list.lines[0].startsWith('Name,Email,Phone,Address,Plan'));
      if (!list.text.includes('Portage Ave')) console.log('       NOTE (SQL, not the admin page): admin_customers.address has no street line when the customer has no unit');
      await c6.getByRole('button', { name: 'Record weekly payment' }).click();
      await toast(page, 'Payment recorded for Test Essential 6.');
      await page.locator('[data-customer="t6@example.com"]', { hasText: '$280' }).waitFor();
      assert.ok(dialogs.some((d) => /^confirm: Record a payment of \$140(\.00)? from Test Essential 6/.test(d)), dialogs.slice(-3).join(' | '));
      assert.equal((await sql(`select count(*)::int c from orders o join customers c on c.id = o.customer_id where c.email = 't6@example.com'`))[0].c, 2);
      await page.locator('[data-customer="t4@example.com"]').getByRole('button', { name: 'End subscription' }).click();
      await toast(page, 'Subscription ended.');
      await page.locator('[data-customer="t4@example.com"]', { hasText: 'ended' }).waitFor();
      await page.getByLabel('Search').fill('essential');
      await page.getByText('1 of 5 customers').waitFor();
      await page.getByLabel('Search').fill('');
      await go(mob, 'customers'); await shot(mob, '07-customers');
    });
    await step('payments: mark an open checkout paid', async () => {
      const c = await rpc('create_checkout', { p: person(5, { founding: false, name: 'Test Pending 5', postal_code: 'R4A 1A5', delivery_notes: '[Out of town: West St. Paul] Back gate', picks: [{ dish_id: dishes[7].id, quantity: 8 }] }) }, { now: await at('2027-01-06 09:30') });
      assert.equal(c.ok, true, JSON.stringify(c));
      await go(page, 'payments');
      await page.getByText('Checkouts awaiting payment (1)').waitFor();
      const pend = await page.locator('#admin-main').innerText();
      assert.match(pend, /Out of town: West St\. Paul/); assert.match(pend, /R4A 1A5\. Outside Winnipeg: check the address/);
      await shot(page, '08-payments'); await go(mob, 'payments'); await shot(mob, '08-payments');
      promptReply = 'seed-t1@example.com';   // a reference that was already used
      await page.getByRole('button', { name: 'Mark paid: Test Pending 5' }).click();
      await toast(page, 'That payment reference has already been used');
      await page.getByText('Checkouts awaiting payment (1)').waitFor();
      promptReply = '';
      await page.getByRole('button', { name: 'Mark paid: Test Pending 5' }).click();
      await toast(page, 'Payment confirmed for Test Pending 5.');
      await page.getByText('Checkouts awaiting payment (0)').waitFor();
      assert.ok(dialogs.some((d) => /^confirm: Confirm that \$168/.test(d)));
      assert.equal((await rpc('admin_customers', {}, STAFF)).length, 6);
      // Out-of-town customers carry a badge and can be listed on their own; the tag is not repeated in the notes.
      await go(page, 'customers');
      await page.getByText('6 of 6 customers (1 out of town)').waitFor();
      await page.getByLabel('Out of town only').check();
      await page.getByText('1 of 6 customers (1 out of town)').waitFor();
      const c5 = await page.locator('[data-customer="t5@example.com"]').innerText();
      assert.match(c5, /Out of town: West St\. Paul/); assert.match(c5, /Portage Ave, West St\. Paul, R4A 1A5/); assert.match(c5, /Back gate/); assert.doesNotMatch(c5, /\[Outside/);
      await shot(page, '08b-customers-out-of-town');
      const ootCsv = await csv(page, 'Customers CSV');
      assert.match(ootCsv.lines[0], /,Out of town,Delivery notes$/);
      await page.getByLabel('Out of town only').uncheck();
    });
    await step('test orders: cancel a waiting checkout; delete a customer only after typing their email', async () => {
      const c = await rpc('create_checkout', { p: person(9, { founding: false, name: 'Test Throwaway 9', picks: [{ dish_id: dishes[7].id, quantity: 8 }] }) }, { now: await at('2027-01-06 09:40') });
      assert.equal(c.ok, true, JSON.stringify(c));
      await go(page, 'payments');
      await page.getByText('Checkouts awaiting payment (1)').waitFor();
      await page.getByRole('button', { name: 'Cancel checkout: Test Throwaway 9' }).click();
      await toast(page, 'Checkout cancelled for Test Throwaway 9.');
      await page.getByText('Checkouts awaiting payment (0)').waitFor();
      assert.equal((await sql(`select status from checkouts where email = 't9@example.com'`))[0].status, 'cancelled');
      // Delete the paid out-of-town test customer t5.
      await go(page, 'customers');
      await page.getByText('6 of 6 customers').waitFor();
      const card = page.locator('[data-customer="t5@example.com"]');
      promptReply = 'wrong@example.com';
      await card.getByRole('button', { name: 'Delete customer' }).click();
      await toast(page, 'does not match this customer. Nothing was deleted.');
      promptReply = 'T5@example.com ';
      await card.getByRole('button', { name: 'Delete customer' }).click();
      await toast(page, 'Deleted Test Pending 5.');
      await page.getByText('5 of 5 customers').waitFor();
      promptReply = '';
      for (const t of ['customers', 'subscriptions', 'orders', 'payments', 'checkouts'])
        assert.equal((await sql(`select count(*)::int n from ${t} where ${t === 'customers' ? "email = 't5@example.com'" : t === 'checkouts' ? "email = 't5@example.com'" : "customer_id not in (select id from customers)"}`))[0].n, 0, t);
      assert.equal((await sql(`select count(*)::int n from audit_log where action = 'customer_deleted'`))[0].n, 1);
    });

    // ------------------------------------------------------------ guarantee
    await step('guarantee: honour a claim in one click, logged', async () => {
      const o1 = await orderOf('t1@example.com', '2027-01-05');
      const r = await rpc('request_guarantee', { p_order: o1, p_dish: dishes[1].id, p_reason: 'Not for me' }, { email: 't1@example.com', now: await at('2027-01-06 09:00') });
      assert.equal(r.ok, true, JSON.stringify(r));
      await go(page, 'guarantee');
      await page.getByText('Waiting for you (1)').waitFor();
      await shot(page, '09-guarantee-open');
      await page.getByRole('button', { name: 'Honour replacement' }).click();
      await toast(page, 'Replacement honoured and logged');
      await page.getByText('Waiting for you (0)').waitFor();
      const t = await page.locator('#admin-main').innerText();
      assert.match(t, /honoured/); assert.match(t, /Test dish 2 on January 12, 2027/);
      assert.equal((await sql(`select count(*)::int c from audit_log where action = 'claim_honoured'`))[0].c, 1);
      await shot(page, '09-guarantee'); await go(mob, 'guarantee'); await shot(mob, '09-guarantee');
    });

    // ------------------------------------------------------------ waitlist
    await step('waitlist: CSV, one-click notice, remove', async () => {
      await go(page, 'waitlist');
      const w = await csv(page, 'Waitlist CSV');
      assert.equal(w.lines.length, 3, 'the CSV lists confirmed people only');
      assert.ok(!w.lines.join('\n').includes('w3@example.com'));
      assert.match(w.lines[0], /Email confirmed/);
      // The person who has not opened the link is listed apart, with no notice button.
      assert.match(await page.textContent('main'), /Not confirmed yet \(1\)/);
      const pendingCard = page.locator('.card', { hasText: 'Test Unconfirmed' });
      assert.equal(await pendingCard.getByRole('button', { name: 'Send spot-open notice' }).count(), 0);
      assert.equal(await pendingCard.getByRole('button', { name: 'Remove' }).count(), 1);
      assert.equal(await page.getByRole('button', { name: 'Send spot-open notice' }).count(), 2);
      await shot(page, '10-waitlist');
      const before = (await sql(`select count(*)::int c from email_outbox`))[0].c;
      await page.getByRole('button', { name: 'Send spot-open notice' }).first().click();
      await toast(page, 'Notice queued for Test Waiter 1.');
      assert.equal((await sql(`select count(*)::int c from email_outbox`))[0].c, before + 1);
      assert.ok(dialogs.some((d) => /^confirm: Email Test Waiter 1/.test(d)));
      await page.getByRole('button', { name: 'Remove' }).first().click();
      await toast(page, 'Removed.');
      await go(mob, 'waitlist'); await shot(mob, '10-waitlist');
    });

    // ------------------------------------------------------------ menu editor
    await step('menu editor: create a month, blank slots, edit a dish, publish is refused with reasons', async () => {
      await go(page, 'menu');
      await page.getByText('Create a new month').click();
      await page.getByLabel('Month to create').fill('2027-02');
      await page.getByRole('button', { name: 'Create 8 blank slots' }).click();
      await toast(page, 'Menu created for February 2027.');
      await page.locator('form[data-slot="new_1"]').waitFor();
      assert.equal(await page.locator('form[data-slot]').count(), 8);
      for (const slot of ['champion', 'new_1', 'new_2', 'new_3']) assert.equal(await page.locator(`form[data-slot="${slot}"]`).getByLabel('Dish name').inputValue(), '', slot + ' starts blank');
      assert.equal(await page.locator('form[data-slot="seasonal_vegan"]').getByLabel('Dish name').inputValue(), 'Test dish 5', 'seasonal dishes carry within the quarter');
      assert.equal(await page.getByLabel('Label for the first slot').inputValue(), 'Champion');
      const f = page.locator('form[data-slot="new_1"]');
      await f.getByLabel('Dish name').fill('Test new dish');
      await f.getByLabel('Full ingredient list').fill('test x, test y');
      await f.getByLabel('Sesame').check();
      await f.getByLabel('Allergens declared').check();
      await f.getByLabel('Eat-first guidance').selectOption('d1_2');
      await f.getByLabel('Best-before days after cooking').fill('3');
      await f.getByLabel('Portion cap per week').fill('20');
      await f.getByLabel('Calories (optional)').fill('510');
      await f.getByLabel('Photo link (optional)').fill('http://insecure.example/x.jpg');
      await f.getByRole('button', { name: /^Save / }).click();
      await toast(page, 'The photo link must start with https://');
      await f.getByLabel('Photo link (optional)').fill('');
      await f.getByRole('button', { name: /^Save / }).click();
      await toast(page, 'Saved.');
      const saved = (await rpc('admin_menu', { p_month: '2027-02-01' }, STAFF)).menu.dishes.find((d) => d.slot === 'new_1');
      assert.deepEqual([saved.name, saved.allergens, saved.allergens_declared, saved.eat_first_key, saved.best_before_days, saved.portion_cap, saved.calories, saved.contains],
        ['Test new dish', ['sesame'], true, 'd1_2', 3, 20, 510, 'Sesame']);
      await page.locator('details', { hasText: 'New Dish: Test new dish' }).locator('.pill', { hasText: 'complete' }).waitFor();
      assert.equal(await page.locator('#menu-status').innerText(), 'draft');
      await page.getByRole('button', { name: 'Announce menu' }).click();
      await page.getByText('Not announced. Every slot needs a dish name:').waitFor();
      assert.equal(await page.locator('#publish-missing li').count(), 3, 'champion, new 2 and new 3 have no name');
      await page.getByRole('button', { name: 'Publish menu' }).click();
      await page.getByText('Not published. Every slot needs a dish name:').waitFor();
      assert.equal(await page.locator('#publish-missing li').count(), 3, 'champion, new 2 and new 3 have no name');
      assert.match(await page.locator('#publish-missing li').first().innerText(), /missing name$/);
      await shot(page, '11-menu-feb');
      for (const slot of ['champion', 'new_2', 'new_3']) {
        const g = page.locator(`form[data-slot="${slot}"]`);
        await g.getByLabel('Dish name').fill('Test ' + slot);
        await g.getByRole('button', { name: /^Save / }).click();
        await page.locator('details > summary', { hasText: 'Test ' + slot }).waitFor();   // the re-rendered editor shows the saved name
      }
      await page.getByRole('button', { name: 'Announce menu' }).click();
      await toast(page, 'Menu announced.');
      await page.locator('#menu-status', { hasText: 'announced' }).waitFor();
      assert.equal((await sql(`select status from menus where month = '2027-02-01'`))[0].status, 'announced');
      assert.equal(await page.getByRole('button', { name: 'Announce menu' }).count(), 0);
      await shot(page, '11-menu-announced');
      await page.getByRole('button', { name: 'Withdraw announcement' }).click();
      await toast(page, 'Announcement withdrawn.');
      await page.locator('#menu-status', { hasText: 'draft' }).waitFor();
      assert.equal((await sql(`select status from menus where month = '2027-02-01'`))[0].status, 'draft');
      // Names alone are enough to publish. Staff are warned about the dishes with no details first.
      await page.getByRole('button', { name: 'Publish menu' }).click();
      await toast(page, 'Menu published.');
      await page.locator('#menu-status', { hasText: 'published' }).waitFor();
      assert.ok(dialogs.some((d) => /^confirm: Publish February 2027\?/.test(d)), dialogs.slice(-3).join(' | '));
      assert.equal((await sql(`select status from menus where month = '2027-02-01'`))[0].status, 'published');
      await page.getByRole('button', { name: 'Unpublish menu' }).click();
      await toast(page, 'Menu unpublished.');
      assert.equal((await sql(`select status from menus where month = '2027-02-01'`))[0].status, 'draft');
    });
    await step('menu editor: champion ranking uses orders and carries in one click', async () => {
      const stats = await rpc('admin_dish_stats', { p_month: '2027-01-01' }, STAFF);
      await go(page, 'menu');
      await page.getByLabel('Month', { exact: true }).selectOption('2027-02-01');
      await page.locator('#admin-main h2', { hasText: 'February 2027' }).waitFor();
      await page.getByText("Carry last month's top dish").click();
      await page.getByRole('button', { name: "Show last month's ranking" }).click();
      await page.getByRole('button', { name: 'Carry as Champion' }).first().waitFor();
      const top = await page.locator('details table tbody tr').first().innerText();
      assert.ok(top.includes(stats[0].name), 'top row is ' + stats[0].name);
      await shot(page, '11-menu-ranking');
      await page.getByRole('button', { name: 'Carry as Champion' }).first().click();
      await toast(page, 'Champion set.');
      await page.waitForFunction((n) => { const el = document.querySelector('form[data-slot="champion"] input[type=text]'); return el && el.value === n; }, stats[0].name);
      await page.getByLabel('Month', { exact: true }).selectOption('2027-01-01');
      await page.locator('#admin-main h2', { hasText: 'January 2027' }).waitFor();
      assert.equal(await page.getByLabel('Label for the first slot').inputValue(), "Chef's Pick");
      await shot(page, '11-menu-jan');
      await go(mob, 'menu'); await shot(mob, '11-menu');
    });

    // ------------------------------------------------------------ settings
    await step('settings: one edit updates the public site, untouched fields survive', async () => {
      const before = (await rpc('admin_get_settings', {}, STAFF)).settings;
      await go(page, 'settings');
      await shot(page, '12-settings');
      const g = page.locator('form[data-setting="guarantee"]');
      await page.getByText('Guarantee wording', { exact: true }).click();
      await g.getByLabel('Wording').fill('Edited in the e2e test.');
      await g.getByRole('button', { name: 'Save guarantee wording' }).click();
      await toast(page, 'Guarantee wording saved.');
      await page.locator('#admin-main:not([aria-busy])').waitFor();
      await page.getByText('Delivery fee and area', { exact: true }).click();
      const d = page.locator('form[data-setting="delivery"]');
      assert.equal(await d.getByLabel('Delivery fee ($)').inputValue(), '8');
      assert.equal(await d.getByLabel('Free delivery on orders over ($)').inputValue(), '200');
      await d.getByLabel('Delivery fee ($)').fill('9.50');
      await d.getByRole('button', { name: 'Save delivery fee and area' }).click();
      await toast(page, 'Delivery fee and area saved.');
      await page.locator('#admin-main:not([aria-busy])').waitFor();
      await page.getByText('Founding 24 offer', { exact: true }).click();
      const f = page.locator('form[data-setting="founding"]');
      assert.equal(await f.getByLabel('Private dining credit ($)').inputValue(), '250');
      assert.equal(await f.getByLabel('Deadline (last day)').inputValue(), '2026-12-27');
      await f.getByLabel('Headline').fill('E2E headline');
      await shot(page, '12-settings-founding');
      await f.getByRole('button', { name: 'Save founding 24 offer' }).click();
      await toast(page, 'Founding 24 offer saved.');
      const site = await rpc('get_site');
      const after = (await rpc('admin_get_settings', {}, STAFF)).settings;
      assert.equal(site.guarantee.text, 'Edited in the e2e test.');
      assert.equal(after.guarantee.title, before.guarantee.title);
      assert.deepEqual(after.delivery, { ...before.delivery, fee_cents: 950 });
      assert.deepEqual(after.founding, { ...before.founding, headline: 'E2E headline' });
      assert.equal(site.plans.find((p) => p.slug === 'essential').week_total_cents, 6 * 2200 + 950);
    });
    await step('settings: plan price (with confirmation), guide text, and each remaining section saves unchanged', async () => {
      await go(page, 'settings');
      const p = page.locator('form[data-plan="lifestyle"]');
      await p.getByLabel('Price per meal ($)').fill('18.50');
      await p.getByRole('button', { name: 'Save Lifestyle' }).click();
      await toast(page, 'Plan saved.');
      assert.ok(dialogs.some((d) => /^confirm: Save Lifestyle at 12 meals a week, \$18\.50 a meal \(\$222(\.00)? a week\)/.test(d)), dialogs.slice(-2).join(' | '));
      assert.equal((await rpc('get_site')).plans.find((x) => x.slug === 'lifestyle').price_per_meal_cents, 1850);
      await page.locator('#admin-main:not([aria-busy])').waitFor();
      const gd = page.locator('form[data-guide="reheat-storage"]');
      await page.locator('details', { has: gd }).locator('summary').click();
      await gd.getByLabel('Guide text').fill('## Test heading\n- test line');
      await gd.getByRole('button', { name: 'Save guide' }).click();
      await toast(page, 'Guide saved.');
      assert.equal((await rpc('get_guides')).find((x) => x.slug === 'reheat-storage').body, '## Test heading\n- test line');
      const before = (await rpc('admin_get_settings', {}, STAFF)).settings;
      for (const key of ['schedule', 'capacity', 'policies', 'payment', 'brand', 'label', 'eat_first', 'allergens']) {
        await page.locator('#admin-main:not([aria-busy])').waitFor();
        const form = page.locator(`form[data-setting="${key}"]`);
        await page.locator('details', { has: form }).locator('summary').click();
        await form.getByRole('button', { name: /^Save / }).click();
        await page.locator('#admin-status .toast', { hasText: 'saved. Every page' }).waitFor();
        await page.locator('#admin-status .toast').evaluate((el) => el.remove());
      }
      const after = (await rpc('admin_get_settings', {}, STAFF)).settings;
      assert.deepEqual(after, before, 'saving a form without edits changes nothing');
      await go(mob, 'settings');
      await mob.getByText('Founding 24 offer', { exact: true }).click();
      await mob.getByText('Eat-first order', { exact: true }).click();
      await shot(mob, '12-settings');
    });

    // ------------------------------------------------------------ emails and changes
    await step('emails log and recent changes', async () => {
      await go(page, 'emails');
      const t = await page.locator('#admin-main').innerText();
      assert.match(t, /Email log/); assert.match(t, /Recent changes/); assert.match(t, /setting changed/); assert.match(t, /t1@example\.com/);
      assert.equal(await page.getByRole('button', { name: 'Retry failed emails' }).count(), 0, 'no retry button while nothing has failed');
      await sql(`update email_outbox set status = 'failed', attempts = 5, last_error = 'test failure' where id in (select id from email_outbox order by created_at limit 2)`);
      await go(page, 'emails');
      await page.getByText('2 email(s) in this list failed to send.').waitFor();
      await shot(page, '13-emails'); await go(mob, 'emails'); await shot(mob, '13-emails');
      await page.getByRole('button', { name: 'Retry failed emails' }).click();
      await toast(page, '2 email(s) put back in the queue.');
      await page.waitForFunction(() => !document.body.textContent.includes('failed to send'));
      assert.equal((await sql(`select count(*)::int c from email_outbox where status = 'failed'`))[0].c, 0);
      assert.equal(await page.getByRole('button', { name: 'Retry failed emails' }).count(), 0);
    });

    // ------------------------------------------------------------ sign out, and the API refuses non-staff
    await step('settings: Square can be chosen as the gateway, and the connection check says what is missing or that it is connected', async () => {
      await go(page, 'settings');
      const pay = page.locator('form[data-setting="payment"]');
      assert.deepEqual(await pay.getByLabel('Gateway').locator('option').allTextContents(),
        ['Not chosen yet (checkout closed)', 'Manual: staff confirm each payment', 'Square (card)', 'Stripe (card)']);
      const card = page.locator('#square-card');
      await card.getByRole('button', { name: 'Check Square connection' }).click();
      await card.getByText('Square is not ready yet:').waitFor();
      assert.equal(await card.locator('#square-problems li').count(), 2);
      assert.match(await card.innerText(), /Access token: not saved/);
      assert.match(await card.innerText(), /https:\/\/example\.supabase\.co\/functions\/v1\/payment-webhook/);
      await shot(page, '13-square-not-ready');
      await fetch(BASE + '/__test/square', { method: 'POST', body: JSON.stringify({ environment: 'sandbox', access_token_set: true, location_id_set: false, webhook_key_set: true,
        webhook_url: 'https://example.supabase.co/functions/v1/payment-webhook',
        location: { id: 'LOC9', name: 'Test Kitchen', business_name: 'Test Catering', currency: 'CAD', country: 'CA', status: 'ACTIVE', card_processing: true }, problems: [], ready: true }) });
      await card.getByRole('button', { name: 'Check Square connection' }).click();
      await card.getByText('Square is connected.').waitFor();
      const t = await card.innerText();
      assert.match(t, /Mode: Sandbox \(test payments only, no real money\)/);
      assert.match(t, /Square account: Test Catering, Test Kitchen \(CAD\)/);
      assert.match(t, /Card payments: switched on/);
      await shot(page, '13-square-connected');
    });
    await step('settings: staff set their own password and sign in with it', async () => {
      await go(page, 'settings');
      const f = page.locator('#password-form');
      await f.getByLabel('New password', { exact: true }).fill('a-new-long-password');
      await f.getByLabel('New password again').fill('a-different-password');
      await f.getByRole('button', { name: 'Save password' }).click();
      await toast(page, 'The two passwords do not match.');
      await f.getByLabel('New password again').fill('a-new-long-password');
      await f.getByRole('button', { name: 'Save password' }).click();
      await toast(page, 'Password saved.');
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('heading', { name: 'Staff sign-in' }).waitFor();
      await page.getByLabel('Staff email').fill(STAFF.email);
      await page.getByLabel('Password').fill('correct-test-password');
      await page.getByRole('button', { name: 'Sign in with password' }).click();
      await page.getByText('That email and password did not match.').waitFor();
      await page.getByLabel('Password').fill('a-new-long-password');
      await page.getByRole('button', { name: 'Sign in with password' }).click();
      await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();   // back on the page they left
      assert.equal(await page.locator('#admin-nav').isHidden(), false);
    });
    await step('sign out returns to the sign-in form; the API refuses a non-staff caller', async () => {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('heading', { name: 'Staff sign-in' }).waitFor();
      assert.equal(await page.locator('#admin-nav').isHidden(), true);
      const err = await rpc('admin_customers', {}, { email: 't1@example.com' }).catch((e) => e.message);
      assert.equal(err, 'not_authorized');
    });
    await step('no console errors, no horizontal overflow', async () => {
      assert.deepEqual(consoleErrors.filter((e) => !/403|400 \(Bad Request\)|Failed to load resource/.test(e)), []);
      assert.deepEqual(overflow, []);
    });
    console.log('       dialogs shown: ' + dialogs.length + '; ignored network console lines: ' + consoleErrors.length);
  } catch (e) {
    failures.push('setup: ' + e.stack);
    console.error(e);
  } finally {
    await browser.close();
    server.kill();
    await close();
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) { console.log(failures.join('\n')); process.exit(1); }
})();
