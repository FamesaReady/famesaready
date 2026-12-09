// Database tests against the Builder Acceptance Checklist.
// Run: npm run db:reset && npm run test:db
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { rpc, sql, setSetting, close } = require('./lib');

const STAFF = { email: 'anthony@famesa.catering' };
const SVC = { role: 'service_role' };
// Winnipeg wall-clock time -> instant (uses the database's own timezone rules).
const at = async (local) => (await sql(`select ($1::timestamp at time zone 'America/Winnipeg') t`, [local]))[0].t.toISOString();

let n = 0;
const person = (over = {}) => {
  n += 1;
  return Object.assign({
    plan: 'weekly-ready', founding: true, name: `Customer ${n}`, email: `c${n}@example.com`,
    phone: '204-555-01' + String(n % 100).padStart(2, '0'), address_line1: `${n} Portage Ave`,
    city: 'Winnipeg', postal_code: 'R3C 0A' + (n % 10), delivery_notes: 'Side door', allergen_flags: [],
  }, over);
};
async function paidCustomer(over = {}, now) {
  const p = person(over);
  if (!p.picks) {   // once a menu is published, checkout requires picks
    const ctx = await rpc('get_checkout_context', {}, { now });
    const meals = { essential: 6, 'weekly-ready': 8, lifestyle: 12 }[p.plan];
    if (ctx.menu) p.picks = [{ dish_id: ctx.menu.dishes[7].id, quantity: meals }];
  }
  const c = await rpc('create_checkout', { p }, { now });
  assert.equal(c.ok, true, JSON.stringify(c));
  const id = (await sql('select id from checkouts where token = $1', [c.checkout.token]))[0].id;
  const r = await rpc('admin_mark_paid', { p_checkout: id, p_ref: 'etransfer-' + n }, { ...STAFF, now });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { p, token: c.checkout.token, checkout: r.checkout };
}
// Back to a clean, freshly seeded database without dropping connections.
const SEED = require('fs').readFileSync(__dirname + '/../supabase/migrations/0005_seed.sql', 'utf8');
async function fresh() {
  await sql(`do $$ declare t record; begin
    for t in select tablename from pg_tables where schemaname = 'public' loop
      execute format('truncate table public.%I restart identity cascade', t.tablename);
    end loop; end $$`);
  await sql('delete from auth.users');
  await sql(SEED);
  await setSetting('payment', { gateway: 'manual' });
}
async function publishJanuaryMenu() {
  await rpc('admin_create_menu', { p_month: '2027-01-01' }, STAFF);
  const m = await rpc('admin_menu', { p_month: '2027-01-01' }, STAFF);
  let i = 0;
  for (const d of m.menu.dishes) {
    i += 1;
    await rpc('admin_save_dish', { p: { id: d.id, name: `Test dish ${i}`, description: 'Test only',
      ingredients: 'test ingredient a, test ingredient b', allergens: i === 1 ? ['milk'] : [],
      allergens_declared: true, eat_first: ['d1_2', 'd2_4', 'd3_5'][i % 3], best_before_days: 5 } }, STAFF);
  }
  const pub = await rpc('admin_publish_menu', { p_month: '2027-01-01', p_publish: true }, STAFF);
  assert.equal(pub.ok, true);
  return (await rpc('admin_menu', { p_month: '2027-01-01' }, STAFF)).menu.dishes;
}

before(fresh);
after(close);

test('checkout stays closed until a payment gateway is chosen', async () => {
  await setSetting('payment', { gateway: 'not_configured' });
  const r = await rpc('create_checkout', { p: person() });
  assert.equal(r.error, 'checkout_closed');
  assert.equal((await rpc('get_site')).checkout_open, false);
  await setSetting('payment', { gateway: 'manual' });
});

test('#4 plan totals: Essential $140, Weekly Ready $168, Lifestyle $216 (free delivery)', async () => {
  const site = await rpc('get_site');
  const by = Object.fromEntries(site.plans.map(p => [p.slug, p]));
  assert.deepEqual([by.essential.week_cents, by.essential.delivery_fee_cents, by.essential.week_total_cents], [13200, 800, 14000]);
  assert.deepEqual([by['weekly-ready'].week_cents, by['weekly-ready'].delivery_fee_cents, by['weekly-ready'].week_total_cents], [16000, 800, 16800]);
  assert.deepEqual([by.lifestyle.week_cents, by.lifestyle.delivery_fee_cents, by.lifestyle.week_total_cents], [21600, 0, 21600]);
  assert.equal(by['weekly-ready'].founding, true);
  assert.equal(by.essential.founding, false);
  assert.equal(by.lifestyle.founding, false);
  for (const slug of ['essential', 'lifestyle', 'weekly-ready']) {
    const c = await rpc('create_checkout', { p: person({ plan: slug, founding: false }) });
    assert.equal(c.checkout.total_cents, by[slug].week_total_cents, slug);
  }
  await sql(`update checkouts set status = 'cancelled'`);
});

test('#1 Founding 24 checkout charges exactly $640 with $0 delivery; first Tuesday is Jan 5, 2027', async () => {
  const c = await rpc('create_checkout', { p: person() });
  assert.equal(c.ok, true);
  assert.deepEqual([c.checkout.subtotal_cents, c.checkout.delivery_fee_cents, c.checkout.total_cents], [64000, 0, 64000]);
  assert.equal(c.checkout.first_delivery_date, '2027-01-05');
  assert.equal(c.checkout.weeks, 4);
  await sql(`update checkouts set status = 'cancelled'`);
});

test('the Founding 24 offer cannot be bought on Essential or Lifestyle', async () => {
  for (const plan of ['essential', 'lifestyle']) {
    assert.equal((await rpc('create_checkout', { p: person({ plan }) })).error, 'founding_plan_only');
  }
});

test('the browser cannot set the price: extra fields are ignored', async () => {
  const c = await rpc('create_checkout', { p: person({ total_cents: 100, subtotal_cents: 1, delivery_fee_cents: 0, weeks: 1 }) });
  assert.equal(c.checkout.total_cents, 64000);
  await sql(`update checkouts set status = 'cancelled'`);
});

test('out-of-area addresses are rejected before payment', async () => {
  assert.equal((await rpc('create_checkout', { p: person({ postal_code: 'R0C 1A0' }) })).error, 'out_of_area');
  assert.equal((await rpc('create_checkout', { p: person({ city: 'Brandon', postal_code: 'R7A 1A1' }) })).error, 'out_of_area');
  assert.equal((await rpc('create_checkout', { p: person({ postal_code: 'nonsense' }) })).error, 'out_of_area');
  assert.equal((await sql(`select count(*)::int c from checkouts where status = 'open'`))[0].c, 0);
});

test('#2 a spot counts only when payment is confirmed; payment is recorded once', async () => {
  await fresh();
  const c = await rpc('create_checkout', { p: person() });
  assert.equal((await rpc('get_site')).founding.status.spots_left, 24, 'an unpaid checkout takes no spot');
  const id = (await sql('select id from checkouts where token = $1', [c.checkout.token]))[0].id;
  const paid = await rpc('admin_mark_paid', { p_checkout: id, p_ref: 'ref-1' }, STAFF);
  assert.equal(paid.ok, true);
  assert.equal(paid.checkout.founding_number, 1);
  assert.equal((await rpc('get_site')).founding.status.spots_left, 23);
  const again = await rpc('confirm_payment', { p_token: c.checkout.token, p_gateway: 'manual', p_ref: 'ref-1', p_amount_cents: 64000 }, SVC);
  assert.equal(again.already, true);
  assert.equal((await sql('select count(*)::int c from subscriptions'))[0].c, 1);
  assert.equal((await sql(`select count(*)::int c from payments where status = 'paid'`))[0].c, 1);
  const orders = await sql(`select delivery_date::text d, total_cents, delivery_fee_cents from orders order by 1`);
  assert.deepEqual(orders.map(o => o.d), ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']);
  assert.ok(orders.every(o => o.total_cents === 16000 && o.delivery_fee_cents === 0));
  const mail = await sql(`select template from email_outbox order by template`);
  assert.deepEqual(mail.map(m => m.template), ['guides', 'payment_confirmation']);
  const guides = (await sql(`select send_after - created_at < interval '24 hours' ok from email_outbox where template = 'guides'`))[0];
  assert.equal(guides.ok, true, 'guides are queued inside 24 hours of payment');
  const sub = (await sql(`select price_lock, price_lock_until::text u, free_delivery_until::text f, locked_price_per_meal_cents l from subscriptions`))[0];
  assert.deepEqual(sub, { price_lock: true, u: '2028-01-05', f: '2027-01-26', l: 2000 });
});

test('a payment for the wrong amount is refused', async () => {
  const c = await rpc('create_checkout', { p: person() });
  const r = await rpc('confirm_payment', { p_token: c.checkout.token, p_gateway: 'x', p_ref: 'bad', p_amount_cents: 100 }, SVC);
  assert.equal(r.error, 'amount_mismatch');
  assert.equal((await rpc('get_site')).founding.status.spots_left, 23);
  await sql(`update checkouts set status = 'cancelled' where status = 'open'`);
});

test('visitors cannot confirm their own payment or read tables', async () => {
  const c = await rpc('create_checkout', { p: person() });
  await assert.rejects(rpc('confirm_payment', { p_token: c.checkout.token, p_gateway: 'x', p_ref: 'y', p_amount_cents: 64000 }), /permission denied/);
  await assert.rejects(rpc('confirm_payment', { p_token: c.checkout.token, p_gateway: 'x', p_ref: 'y', p_amount_cents: 64000 }, { email: 'c1@example.com' }), /permission denied/);
  await assert.rejects(rpc('run_scheduled_tasks', {}, { email: 'c1@example.com' }), /permission denied/);
  const { api } = require('./lib');
  const cl = await api.connect();
  try {
    for (const role of ['anon', 'authenticated']) {
      await cl.query(`set role ${role}`);
      await assert.rejects(cl.query('select * from customers'), /permission denied/);
      await assert.rejects(cl.query('select * from settings'), /permission denied/);
      await assert.rejects(cl.query(`update plans set price_per_meal_cents = 1`), /permission denied/);
    }
  } finally { await cl.query('reset role'); cl.release(); }
  await sql(`update checkouts set status = 'cancelled' where status = 'open'`);
});

test('#2 #3 hard cap: the 25th buyer is offered the waitlist, never a spot', async () => {
  await fresh();
  for (let i = 0; i < 23; i++) await paidCustomer();
  assert.equal((await rpc('get_site')).founding.status.spots_left, 1);
  // Two people go for the last spot at the same moment.
  const [a, b] = await Promise.all([rpc('create_checkout', { p: person() }), rpc('create_checkout', { p: person() })]);
  const oks = [a, b].filter(x => x.ok), held = [a, b].filter(x => x.error === 'spots_held');
  assert.equal(oks.length, 1, 'exactly one gets the hold');
  assert.equal(held.length, 1, 'the other is told the last spot is being checked out');
  assert.equal((await rpc('get_site')).founding.status.spots_left, 1, 'the hold is still not a paid spot');
  const id = (await sql('select id from checkouts where token = $1', [oks[0].checkout.token]))[0].id;
  const paid = await rpc('admin_mark_paid', { p_checkout: id, p_ref: 'last' }, STAFF);
  assert.equal(paid.checkout.founding_number, 24);
  const site = await rpc('get_site');
  assert.equal(site.founding.status.spots_left, 0);
  assert.equal(site.founding.status.open, false);
  assert.equal(site.founding.status.reason, 'full');
  assert.equal((await rpc('create_checkout', { p: person() })).error, 'founding_full');
  assert.equal((await sql('select count(*)::int c from subscriptions where is_founding'))[0].c, 24);
  const nums = await sql('select founding_number from subscriptions order by 1');
  assert.deepEqual(nums.map(r => r.founding_number), Array.from({ length: 24 }, (_, i) => i + 1));
  const w = await rpc('join_waitlist', { p: { name: 'Late Buyer', email: 'late@example.com', phone: '2045550000', plan_interest: 'weekly-ready' } });
  assert.deepEqual(w, { ok: true, position: 1 });
  const w2 = await rpc('join_waitlist', { p: { name: 'Later Buyer', email: 'later@example.com' } });
  assert.equal(w2.position, 2);
  assert.equal((await rpc('join_waitlist', { p: { name: 'Late Buyer', email: 'late@example.com' } })).position, 1, 'joining twice keeps your place');
});

test('an abandoned checkout releases its hold; a late payment with no spot left is flagged for refund', async () => {
  await fresh();
  for (let i = 0; i < 23; i++) await paidCustomer();
  const t0 = await at('2026-12-10 12:00');
  const slow = await rpc('create_checkout', { p: person() }, { now: t0 });
  assert.equal(slow.ok, true);
  const t1 = await at('2026-12-11 13:00');   // manual hold is 24 hours
  const quick = await rpc('create_checkout', { p: person() }, { now: t1 });
  assert.equal(quick.ok, true, 'the lapsed hold no longer blocks the last spot');
  const id = (await sql('select id from checkouts where token = $1', [quick.checkout.token]))[0].id;
  await rpc('admin_mark_paid', { p_checkout: id, p_ref: 'quick' }, { ...STAFF, now: t1 });
  const late = await rpc('confirm_payment', { p_token: slow.checkout.token, p_gateway: 'card', p_ref: 'late-1', p_amount_cents: 64000 }, { ...SVC, now: t1 });
  assert.equal(late.error, 'overflow');
  assert.equal((await sql('select count(*)::int c from subscriptions where is_founding'))[0].c, 24);
  const pend = await rpc('admin_pending_checkouts', {}, STAFF);
  assert.equal(pend.needs_refund.length, 1);
});

test('#3 Founding 24 closes automatically after December 27, 2026', async () => {
  await fresh();
  const before_ = await at('2026-12-27 23:58');
  const after_ = await at('2026-12-28 00:00');
  assert.equal((await rpc('get_site', {}, { now: before_ })).founding.status.open, true);
  assert.equal((await rpc('create_checkout', { p: person() }, { now: before_ })).ok, true);
  const s = await rpc('get_site', {}, { now: after_ });
  assert.equal(s.founding.status.open, false);
  assert.equal(s.founding.status.reason, 'deadline');
  assert.equal(s.founding.status.spots_left, 0);
  assert.equal((await rpc('create_checkout', { p: person() }, { now: after_ })).error, 'founding_closed');
  const reg = await rpc('create_checkout', { p: person({ founding: false }) }, { now: after_ });
  assert.equal(reg.checkout.total_cents, 16800, 'Weekly Ready at the regular price is still available');
});

test('one Founding 24 membership per household, one subscription per person', async () => {
  await fresh();
  const first = await paidCustomer({ address_line1: '100 Main St', unit: '4', postal_code: 'R3C 1A1' });
  const same = await rpc('create_checkout', { p: person({ address_line1: '100 main st', unit: '4', postal_code: 'r3c1a1' }) });
  assert.equal(same.error, 'household_exists');
  const again = await rpc('create_checkout', { p: person({ email: first.p.email }) });
  assert.equal(again.error, 'already_customer');
});

test('#5 menu editor: 8 blank slots, Chef\'s Pick in January, nothing pre-filled, publish needs every field', async () => {
  await fresh();
  const made = await rpc('admin_create_menu', { p_month: '2027-01-01' }, STAFF);
  assert.equal(made.ok, true);
  const m = (await rpc('admin_menu', { p_month: '2027-01-01' }, STAFF)).menu;
  assert.equal(m.dishes.length, 8);
  assert.equal(m.champion_label, "Chef's Pick");
  assert.deepEqual(m.dishes.map(d => d.slot), ['champion', 'new_1', 'new_2', 'new_3', 'seasonal_vegan', 'seasonal_pasta', 'seasonal_land', 'seasonal_sea']);
  assert.deepEqual(m.dishes.map(d => d.slot_label), ["Chef's Pick", 'New Dish', 'New Dish', 'New Dish', 'Seasonal · Vegan', 'Seasonal · Pasta', 'Seasonal · Land', 'Seasonal · Sea']);
  assert.ok(m.dishes.every(d => d.name === '' && d.ingredients === '' && d.description === ''), 'no dish is pre-filled');
  const pub = await rpc('admin_publish_menu', { p_month: '2027-01-01', p_publish: true }, STAFF);
  assert.equal(pub.error, 'incomplete');
  assert.equal(pub.missing.length, 8);
  assert.equal(await rpc('get_menu'), null, 'an unpublished menu is not public');
  await sql('delete from menus');
  await publishJanuaryMenu();
  assert.equal((await rpc('get_menu')).dishes.length, 8);
  // February: seasonal dishes stay for the quarter, the Champion slot is earned, New slots are blank.
  await rpc('admin_create_menu', { p_month: '2027-02-01' }, STAFF);
  const feb = (await rpc('admin_menu', { p_month: '2027-02-01' }, STAFF)).menu;
  assert.equal(feb.champion_label, 'Champion');
  assert.ok(feb.dishes.filter(d => d.slot.startsWith('seasonal_')).every(d => d.name !== ''));
  assert.ok(feb.dishes.filter(d => !d.slot.startsWith('seasonal_')).every(d => d.name === ''));
  // April is a new quarter: nothing carries.
  await rpc('admin_create_menu', { p_month: '2027-03-01' }, STAFF);
  await rpc('admin_create_menu', { p_month: '2027-04-01' }, STAFF);
  const apr = (await rpc('admin_menu', { p_month: '2027-04-01' }, STAFF)).menu;
  assert.ok(apr.dishes.every(d => d.name === ''));
});

test('picks: window, count, ownership, portion caps and the Friday lock are enforced on the server', async () => {
  await fresh();
  const dishes = await publishJanuaryMenu();
  const a = await paidCustomer({ allergen_flags: ['milk'] });
  const b = await paidCustomer();
  const A = { email: a.p.email }, B = { email: b.p.email };
  const orderA = (await rpc('my_account', {}, A)).next_order;
  const orderB = (await rpc('my_account', {}, B)).next_order;
  assert.equal(orderA.delivery_date, '2027-01-05');
  const eight = [{ dish_id: dishes[0].id, quantity: 4 }, { dish_id: dishes[1].id, quantity: 4 }];

  const tue = await at('2026-12-29 12:00'), wed = await at('2026-12-30 09:00');
  const fri = await at('2027-01-01 23:00'), sat = await at('2027-01-02 00:00');
  assert.equal((await rpc('save_picks', { p_order: orderA.id, p_items: eight }, { ...A, now: tue })).error, 'window_not_open');
  assert.equal((await rpc('save_picks', { p_order: orderA.id, p_items: [{ dish_id: dishes[0].id, quantity: 6 }] }, { ...A, now: wed })).error, 'wrong_count');
  assert.equal((await rpc('save_picks', { p_order: orderA.id, p_items: [{ dish_id: dishes[0].id, quantity: 9 }] }, { ...A, now: wed })).error, 'wrong_count');
  assert.equal((await rpc('save_picks', { p_order: orderB.id, p_items: eight }, { ...A, now: wed })).error, 'not_found', "cannot edit someone else's order");
  await assert.rejects(rpc('save_picks', { p_order: orderA.id, p_items: eight }, { now: wed }), /permission denied/, 'must be signed in');
  const ok = await rpc('save_picks', { p_order: orderA.id, p_items: eight }, { ...A, now: wed });
  assert.equal(ok.ok, true);
  assert.equal(ok.order.items.reduce((s, i) => s + i.quantity, 0), 8);

  // Portion cap: dish 1 capped at 6. A holds 4, so B can take 2 but not 4.
  await rpc('admin_save_dish', { p: { ...dishes[0], id: dishes[0].id, eat_first: dishes[0].eat_first.key, portion_cap: 6 } }, STAFF);
  const tooMany = await rpc('save_picks', { p_order: orderB.id, p_items: eight }, { ...B, now: wed });
  assert.equal(tooMany.error, 'dish_sold_out');
  assert.equal(tooMany.remaining, 2);
  const fits = await rpc('save_picks', { p_order: orderB.id, p_items: [{ dish_id: dishes[0].id, quantity: 2 }, { dish_id: dishes[2].id, quantity: 6 }] }, { ...B, now: wed });
  assert.equal(fits.ok, true);
  const dash = await rpc('admin_dashboard', {}, { ...STAFF, now: wed });
  assert.equal(dash.low_stock.length, 1, 'low-stock warning when a dish hits its cap');
  const menuNow = await rpc('get_checkout_context', {}, { now: wed });
  assert.equal(menuNow.menu.dishes[0].sold_out, true, 'that dish closes, not the whole menu');
  assert.equal(menuNow.menu.dishes[1].sold_out, false);

  // Changes are allowed until Friday night, refused after.
  const change = [{ dish_id: dishes[1].id, quantity: 8 }];
  assert.equal((await rpc('save_picks', { p_order: orderA.id, p_items: change }, { ...A, now: fri })).ok, true);
  assert.equal((await rpc('save_picks', { p_order: orderA.id, p_items: eight }, { ...A, now: sat })).error, 'window_closed');
  assert.equal((await rpc('repeat_last_week', { p_order: orderA.id }, { ...A, now: sat })).error, 'nothing_to_repeat');

  // #6 Friday close produces a locked production sheet with correct portions and allergen flags.
  await rpc('save_picks', { p_order: orderA.id, p_items: [{ dish_id: dishes[0].id, quantity: 1 }, { dish_id: dishes[1].id, quantity: 7 }] }, { ...A, now: fri });
  const open = await rpc('admin_production', { p_date: '2027-01-05' }, { ...STAFF, now: fri });
  assert.equal(open.locked, false);
  const sheet = await rpc('admin_production', { p_date: '2027-01-05' }, { ...STAFF, now: sat });
  assert.equal(sheet.locked, true);
  assert.deepEqual(sheet.dishes.map(d => d.portions), [3, 7, 6, 0, 0, 0, 0, 0]);
  assert.equal(sheet.meals_picked, 16);
  assert.equal(sheet.meals_paid, 16);
  assert.equal(sheet.dishes[0].contains, 'Milk');
  assert.equal(sheet.allergen_alerts.length, 1, 'customer flagged milk and picked a dish containing milk');
  assert.equal(sheet.allergen_alerts[0].name, a.p.name);
  assert.equal(sheet.pack_list.length, 2);
  assert.equal(sheet.no_picks.length, 0);

  // #7 Run sheet: route order, phone, notes, check-off per drop, customer notices.
  let run = await rpc('admin_run_sheet', { p_date: '2027-01-05' }, STAFF);
  assert.equal(run.drops.length, 2);
  await rpc('admin_set_route', { p_date: '2027-01-05', p_order_ids: [orderB.id, orderA.id] }, STAFF);
  run = await rpc('admin_run_sheet', { p_date: '2027-01-05' }, STAFF);
  assert.deepEqual(run.drops.map(d => d.order_id), [orderB.id, orderA.id]);
  assert.ok(run.drops.every(d => d.phone && d.notes === 'Side door' && d.meals === 8));
  const tuesday = await at('2027-01-05 10:00');
  assert.equal((await rpc('admin_start_run', { p_date: '2027-01-05' }, { ...STAFF, now: tuesday })).drops, 2);
  await rpc('admin_mark_delivered', { p_order: orderB.id }, { ...STAFF, now: tuesday });
  run = await rpc('admin_run_sheet', { p_date: '2027-01-05' }, STAFF);
  assert.deepEqual(run.drops.map(d => d.status), ['delivered', 'out_for_delivery']);
  const notices = await sql(`select template, count(*)::int c from email_outbox where template in ('out_for_delivery','delivered') group by 1 order by 1`);
  assert.deepEqual(notices, [{ template: 'delivered', c: 1 }, { template: 'out_for_delivery', c: 2 }]);

  // Ratings feed the Champion. Only after delivery, only for dishes you ordered.
  const wk1 = await at('2027-01-07 12:00');
  assert.equal((await rpc('rate_dish', { p_order: orderB.id, p_dish: dishes[2].id, p_rating: 5 }, { ...B, now: wk1 })).ok, true);
  assert.equal((await rpc('rate_dish', { p_order: orderB.id, p_dish: dishes[5].id, p_rating: 5 }, { ...B, now: wk1 })).error, 'not_found');
  assert.equal((await rpc('rate_dish', { p_order: orderA.id, p_dish: dishes[1].id, p_rating: 5 }, { ...B, now: wk1 })).error, 'not_found');
  const stats = await rpc('admin_dish_stats', { p_month: '2027-01-01' }, STAFF);
  assert.equal(stats[0].name, 'Test dish 2', 'most ordered dish ranks first');
  // Champion carries over unchanged into the next month.
  await rpc('admin_create_menu', { p_month: '2027-02-01' }, STAFF);
  await rpc('admin_carry_champion', { p_month: '2027-02-01', p_source: stats[0].id }, STAFF);
  const feb = (await rpc('admin_menu', { p_month: '2027-02-01' }, STAFF)).menu;
  assert.equal(feb.dishes[0].name, 'Test dish 2');
  assert.equal(feb.champion_label, 'Champion');

  // Repeat last week, one tap, in the next window.
  const wed2 = await at('2027-01-06 09:00');
  const next = (await rpc('my_account', {}, { ...B, now: wed2 })).next_order;
  assert.equal(next.delivery_date, '2027-01-12');
  assert.equal(next.window_state, 'open');
  const rep = await rpc('repeat_last_week', { p_order: next.id }, { ...B, now: wed2 });
  assert.equal(rep.ok, true, JSON.stringify(rep));
  assert.equal((await sql('select picks_source from orders where id = $1', [next.id]))[0].picks_source, 'repeat');

  // Guarantee: customer reports, staff honour with one call, and it is logged.
  assert.equal((await rpc('request_guarantee', { p_order: orderB.id, p_dish: dishes[2].id, p_reason: 'Not for me' }, B)).ok, true);
  assert.equal((await rpc('request_guarantee', { p_order: orderA.id, p_dish: dishes[1].id, p_reason: 'x' }, B)).error, 'not_found');
  const claims = await rpc('admin_claims', {}, STAFF);
  assert.equal(claims[0].status, 'requested');
  await rpc('admin_resolve_claim', { p_claim: claims[0].id, p_honour: true }, { ...STAFF, now: wed2 });
  const done = (await rpc('admin_claims', {}, STAFF))[0];
  assert.equal(done.status, 'honoured');
  assert.equal(done.replacement_dish, 'Test dish 3');
  assert.equal(done.replacement_date, '2027-01-12');
  assert.equal((await sql(`select count(*)::int c from audit_log where action = 'claim_honoured'`))[0].c, 1);
});

test('#9 the $250 credit: locked with week progress, unlocks after four paid weeks, expires 6 months later', async () => {
  await fresh();
  const a = await paidCustomer();
  const A = { email: a.p.email };
  const credit = async (local) => (await rpc('my_account', {}, { ...A, now: await at(local) })).credit;
  let c = await credit('2026-12-20 12:00');
  assert.deepEqual([c.status, c.weeks_done, c.weeks_needed, c.amount_cents], ['locked', 0, 4, 25000]);
  assert.equal((await credit('2027-01-05 12:00')).weeks_done, 1);
  assert.equal((await credit('2027-01-13 12:00')).weeks_done, 2);
  assert.equal((await credit('2027-01-20 12:00')).weeks_done, 3);
  await rpc('run_scheduled_tasks', {}, { ...SVC, now: await at('2027-01-25 12:00') });
  assert.equal((await credit('2027-01-25 12:00')).status, 'locked', 'three weeks is not four');
  await rpc('run_scheduled_tasks', {}, { ...SVC, now: await at('2027-01-27 08:00') });
  c = await credit('2027-01-27 09:00');
  assert.equal(c.status, 'unlocked');
  assert.equal(c.expires_at.slice(0, 10), '2027-07-27');
  assert.equal((await sql(`select count(*)::int c from email_outbox where template = 'credit_unlocked'`))[0].c, 1);
  await rpc('run_scheduled_tasks', {}, { ...SVC, now: await at('2027-01-28 08:00') });
  assert.equal((await sql(`select count(*)::int c from email_outbox where template = 'credit_unlocked'`))[0].c, 1, 'sent once');
  await rpc('run_scheduled_tasks', {}, { ...SVC, now: await at('2027-07-28 08:00') });
  assert.equal((await credit('2027-07-28 09:00')).status, 'expired');
});

test('after month one a Founding member pays $160 + $8 = $168; the price stays locked if prices rise', async () => {
  await fresh();
  const a = await paidCustomer();
  const sub = (await sql('select id from subscriptions'))[0].id;
  await rpc('admin_save_plan', { p_slug: 'weekly-ready', p_name: 'Weekly Ready', p_meals: 8, p_price_cents: 2300, p_active: true }, STAFF);
  const cust = (await rpc('admin_customers', {}, STAFF))[0];
  assert.deepEqual([cust.next_charge.delivery_date, cust.next_charge.subtotal_cents, cust.next_charge.delivery_fee_cents, cust.next_charge.total_cents], ['2027-02-02', 16000, 800, 16800]);
  const wk5 = await rpc('admin_add_paid_week', { p_subscription: sub, p_ref: 'wk5' }, STAFF);
  assert.equal(wk5.delivery_date, '2027-02-02');
  assert.equal((await sql(`select total_cents from orders where delivery_date = '2027-02-02'`))[0].total_cents, 16800);
  // A new non-founding Weekly Ready customer pays the new price.
  const reg = await rpc('create_checkout', { p: person({ founding: false }) });
  assert.equal(reg.checkout.total_cents, 8 * 2300 + 800);
});

test('#10 one admin edit updates prices, dates and guarantee wording everywhere', async () => {
  await fresh();
  await rpc('admin_save_setting', { p_key: 'guarantee', p_value: { title: 'First Week Replacement Guarantee', text: 'Edited wording.' } }, STAFF);
  await rpc('admin_save_plan', { p_slug: 'essential', p_name: 'Essential', p_meals: 6, p_price_cents: 2300, p_active: true }, STAFF);
  const f = (await rpc('admin_get_settings', {}, STAFF)).settings.founding;
  await rpc('admin_save_setting', { p_key: 'founding', p_value: { ...f, deadline: '2026-12-20' } }, STAFF);
  const site = await rpc('get_site');
  assert.equal(site.guarantee.text, 'Edited wording.');
  assert.equal(site.plans.find(p => p.slug === 'essential').week_total_cents, 6 * 2300 + 800);
  assert.equal(site.founding.status.deadline, '2026-12-20');
  const c = await rpc('create_checkout', { p: person({ plan: 'essential', founding: false }) });
  assert.equal(c.checkout.total_cents, 14600);
  const batch = await rpc('outbox_claim', {}, SVC);
  assert.equal(batch.site.guarantee.text, 'Edited wording.', 'emails render from the same source');
  assert.equal((await rpc('admin_save_setting', { p_key: 'guarantee', p_value: { title: 'x', text: 'y' } }, { email: 'c1@example.com' }).catch(e => e.message)), 'not_authorized');
  assert.ok((await sql(`select count(*)::int c from audit_log where action in ('setting_changed','plan_changed')`))[0].c >= 3, 'edits are logged');
});

test('automated emails are queued once each, at the right time', async () => {
  await fresh();
  const a = await paidCustomer();          // joins before the menu is published: picks in the window
  await publishJanuaryMenu();
  const count = async (t) => (await sql(`select count(*)::int c from email_outbox where template = $1`, [t]))[0].c;
  const run = async (local) => rpc('run_scheduled_tasks', {}, { ...SVC, now: await at(local) });
  await run('2026-12-29 12:00');
  assert.equal(await count('window_open'), 0, 'nothing before Wednesday');
  await run('2026-12-30 08:00'); await run('2026-12-30 08:05');
  assert.equal(await count('window_open'), 1);
  assert.equal(await count('window_closing'), 0);
  await run('2027-01-01 13:00'); await run('2027-01-01 14:00');
  assert.equal(await count('window_closing'), 1, 'Friday reminder for anyone who has not picked');
  await run('2027-01-04 09:30'); await run('2027-01-04 15:00');
  assert.equal(await count('delivery_reminder'), 1, 'Monday reminder');
  await run('2027-01-07 11:00'); await run('2027-01-08 11:00');
  assert.equal(await count('week1_checkin'), 1);
  // Someone who has picked gets neither window email.
  const b = await paidCustomer({ founding: false }, await at('2027-01-06 09:00'));
  const B = { email: b.p.email, now: await at('2027-01-06 10:00') };
  const order = (await rpc('my_account', {}, B)).next_order;
  const dishes = (await rpc('get_menu')).dishes;
  await rpc('save_picks', { p_order: order.id, p_items: [{ dish_id: dishes[0].id, quantity: 8 }] }, B);
  await run('2027-01-08 14:00');
  assert.equal((await sql(`select count(*)::int c from email_outbox where to_email = $1 and template like 'window%'`, [b.p.email]))[0].c, 0);
  // Sender: claim, report, retry on failure.
  const batch = await rpc('outbox_claim', { p_limit: 50 }, { ...SVC, now: await at('2027-01-09 00:00') });
  assert.ok(batch.emails.length >= 5);
  await rpc('outbox_done', { p_id: batch.emails[0].id, p_ok: true, p_ref: 'msg-1', p_error: null }, SVC);
  await rpc('outbox_done', { p_id: batch.emails[1].id, p_ok: false, p_ref: null, p_error: 'provider down' }, SVC);
  const st = await sql(`select status from email_outbox where id = any($1) order by status`, [[batch.emails[0].id, batch.emails[1].id]]);
  assert.deepEqual(st.map(s => s.status), ['pending', 'sent']);
});

test('default picks after the Friday close only repeat last week when that policy is switched on', async () => {
  await fresh();
  const a = await paidCustomer();
  const dishes = await publishJanuaryMenu();
  const A = { email: a.p.email };
  const o1 = (await rpc('my_account', {}, A)).next_order;
  await rpc('save_picks', { p_order: o1.id, p_items: [{ dish_id: dishes[3].id, quantity: 8 }] }, { ...A, now: await at('2026-12-30 09:00') });
  const sat2 = await at('2027-01-09 00:30');
  let r = await rpc('run_scheduled_tasks', {}, { ...SVC, now: sat2 });
  assert.equal(r.default_picks_applied, 0, 'default is staff review: nothing is chosen for the customer');
  const sheet = await rpc('admin_production', { p_date: '2027-01-12' }, { ...STAFF, now: sat2 });
  assert.equal(sheet.no_picks.length, 1, 'staff see who has not picked');
  await setSetting('policies', { default_picks: 'repeat_last_week' });
  r = await rpc('run_scheduled_tasks', {}, { ...SVC, now: sat2 });
  assert.equal(r.default_picks_applied, 1);
  assert.equal((await sql(`select picks_source from orders where delivery_date = '2027-01-12'`))[0].picks_source, 'default');
});

test('account: customers see only their own data; address changes skip locked orders', async () => {
  await fresh();
  const a = await paidCustomer(), b = await paidCustomer();
  assert.deepEqual(await rpc('my_account'), { signed_in: false });
  const stranger = await rpc('my_account', {}, { email: 'stranger@example.com' });
  assert.equal(stranger.customer, null);
  const acct = await rpc('my_account', {}, { email: a.p.email });
  assert.equal(acct.customer.name, a.p.name);
  assert.equal(acct.subscription.weeks_paid, 4);
  assert.equal(acct.payments.length, 1);
  assert.equal(acct.payments[0].amount_cents, 64000);
  assert.equal(acct.upcoming.length, 4);
  assert.ok(!JSON.stringify(acct).includes(b.p.email));
  const mid = await at('2027-01-09 12:00');   // Jan 12 is locked (closed Fri Jan 8); Jan 19 is not
  const moved = await rpc('update_my_details', { p: { address_line1: '55 New St', postal_code: 'R2M 2B2', delivery_notes: 'Buzz 12' } }, { email: a.p.email, now: mid });
  assert.equal(moved.ok, true);
  const rows = await sql(`select delivery_date::text d, address->>'line1' l from orders where customer_id = (select id from customers where email = $1) order by 1`, [a.p.email]);
  assert.deepEqual(rows.map(r => r.l), [`${a.p.address_line1}`, `${a.p.address_line1}`, '55 New St', '55 New St']);
  assert.equal((await rpc('update_my_details', { p: { address_line1: '1 Far Rd', postal_code: 'R0A 0A0' } }, { email: a.p.email })).error, 'out_of_area');
});

test('gateway renewals add one paid Tuesday each and are recorded once', async () => {
  await fresh();
  const p = person({ plan: 'essential', founding: false });
  const c = await rpc('create_checkout', { p });
  const paid = await rpc('confirm_payment', { p_token: c.checkout.token, p_gateway: 'card', p_ref: 'pay_1', p_amount_cents: 14000, p_gateway_subscription: 'sub_123' }, SVC);
  assert.equal(paid.ok, true);
  const r1 = await rpc('record_renewal', { p_gateway: 'card', p_subscription_ref: 'sub_123', p_ref: 'inv_2', p_amount_cents: 14000 }, SVC);
  assert.equal(r1.delivery_date, '2027-01-12');
  const r2 = await rpc('record_renewal', { p_gateway: 'card', p_subscription_ref: 'sub_123', p_ref: 'inv_2', p_amount_cents: 14000 }, SVC);
  assert.equal(r2.already, true);
  assert.equal((await sql('select count(*)::int c from orders'))[0].c, 2);
});

test('dashboard: retention at weeks 5, 8 and 12', async () => {
  await fresh();
  await paidCustomer(); await paidCustomer();
  const sub = (await sql('select id from subscriptions order by founding_number limit 1'))[0].id;
  await rpc('admin_add_paid_week', { p_subscription: sub, p_ref: 'w5' }, STAFF);   // one of two continues to week 5
  const d = await rpc('admin_dashboard', {}, { ...STAFF, now: await at('2027-02-03 12:00') });
  assert.deepEqual(d.retention.find(r => r.week === 5), { week: 5, cohort: 2, retained: 1 });
  assert.deepEqual(d.retention.find(r => r.week === 8), { week: 8, cohort: 0, retained: 0 });
  assert.equal(d.collected_cents, 64000 * 2 + 16800);
  assert.equal(d.founding_ending.length, 2, 'members with nothing paid beyond the coming week are flagged');
});

test('a second, different payment on an already-paid checkout is flagged for refund', async () => {
  await fresh();
  const c = await rpc('create_checkout', { p: person() });
  const args = { p_token: c.checkout.token, p_gateway: 'stripe', p_amount_cents: 64000 };
  assert.equal((await rpc('confirm_payment', { ...args, p_ref: 'pi_first' }, SVC)).ok, true);
  const again = await rpc('confirm_payment', { ...args, p_ref: 'pi_first' }, SVC);     // webhook retry: harmless
  assert.equal(again.already, true); assert.equal(again.duplicate_payment, undefined);
  const second = await rpc('confirm_payment', { ...args, p_ref: 'pi_second' }, SVC);  // paid twice
  assert.equal(second.duplicate_payment, true);
  await rpc('confirm_payment', { ...args, p_ref: 'pi_second' }, SVC);
  const pays = await sql(`select gateway_ref, status from payments order by created_at`);
  assert.deepEqual(pays, [{ gateway_ref: 'pi_first', status: 'paid' }, { gateway_ref: 'pi_second', status: 'needs_refund' }]);
  assert.equal((await sql(`select count(*)::int n from subscriptions`))[0].n, 1);
});

test('with Stripe the hold outlasts the hosted payment page (40 minutes or more)', async () => {
  await fresh();
  await setSetting('payment', { gateway: 'stripe' });
  const now = await at('2026-12-10 12:00:00');
  const c = await rpc('create_checkout', { p: person() }, { now });
  const mins = (new Date(c.checkout.hold_expires_at) - new Date(now)) / 60000;
  assert.ok(mins >= 40, 'hold is ' + mins + ' minutes');
});

test('the guides email waits until every guide is written; failed emails can be requeued', async () => {
  await fresh();
  const now = await at('2026-12-10 12:00:00'), later = await at('2026-12-10 13:00:00');
  await paidCustomer({}, now);
  let batch = await rpc('outbox_claim', { p_limit: 20 }, { ...SVC, now: later });
  assert.deepEqual(batch.emails.map((e) => e.template), ['payment_confirmation']);
  await rpc('outbox_done', { p_id: batch.emails[0].id, p_ok: true, p_ref: 'test', p_error: null }, SVC);
  await sql(`update guides set body = 'Written.'`);
  batch = await rpc('outbox_claim', { p_limit: 20 }, { ...SVC, now: later });
  assert.deepEqual(batch.emails.map((e) => e.template), ['guides']);
  await sql(`update email_outbox set status = 'failed', attempts = 5 where template = 'guides'`);
  const r = await rpc('admin_retry_failed_emails', {}, STAFF);
  assert.equal(r.requeued, 1);
  assert.equal((await sql(`select count(*)::int n from email_outbox where status = 'pending' and attempts = 0`))[0].n, 1);
});

test('January 2027 menu: announced with the eight supplied dishes; cannot be picked or published until allergens are declared', async () => {
  await fresh();
  await sql(require('fs').readFileSync(__dirname + '/../supabase/migrations/0007_january_2027_menu.sql', 'utf8'));
  const menu = await rpc('get_menu');
  assert.equal(menu.announced, true);
  assert.deepEqual(menu.dishes.map((d) => [d.slot, d.name]), [
    ['champion', 'Red Wine Braised Beef'], ['new_1', 'Chicken & Gnocchi'], ['new_2', 'Vegetable Chicken Meatballs'], ['new_3', 'Pesto Penne'],
    ['seasonal_vegan', 'Coconut Chickpea Curry'], ['seasonal_pasta', 'Macaroni with Lentil & Mushroom Ragu'],
    ['seasonal_land', 'BBQ Pulled Pork'], ['seasonal_sea', 'Miso Salmon']]);
  assert.equal(menu.dishes[0].ingredients, undefined, 'no ingredient or allergen claims while only announced');
  const ctx = await rpc('get_checkout_context');
  assert.equal(ctx.menu, null); assert.equal(ctx.menu_announced, true);
  const c = await rpc('create_checkout', { p: person() });      // sign-up works; picks come later
  assert.equal(c.ok, true); assert.equal(c.checkout.picks_later, true);
  const pub = await rpc('admin_publish_menu', { p_month: '2027-01-01', p_publish: true }, STAFF);
  assert.equal(pub.error, 'incomplete'); assert.equal(pub.missing.length, 8);
  // Announce needs all eight names; a draft is not public.
  assert.equal((await rpc('admin_announce_menu', { p_month: '2027-01-01', p_announce: false }, STAFF)).ok, true);
  assert.equal(await rpc('get_menu'), null);
  await sql(`update dishes set name = '' where slot = 'new_3'`);
  assert.equal((await rpc('admin_announce_menu', { p_month: '2027-01-01', p_announce: true }, STAFF)).error, 'incomplete');
  await assert.rejects(rpc('admin_announce_menu', { p_month: '2027-01-01', p_announce: true }, { email: 'someone@example.com' }));
});

test('admin: addresses show the street with or without a unit; a reused payment reference is refused cleanly; dashboard shows the week being cooked', async () => {
  await fresh();
  const now = await at('2026-12-10 12:00:00');
  const a = await paidCustomer({ unit: '' }, now);
  const b = person({ unit: '4B' });
  const cb = await rpc('create_checkout', { p: b }, { now });
  const idB = (await sql('select id from checkouts where token = $1', [cb.checkout.token]))[0].id;
  const refA = (await sql(`select gateway_ref from payments limit 1`))[0].gateway_ref;
  const dup = await rpc('admin_mark_paid', { p_checkout: idB, p_ref: refA }, { ...STAFF, now });
  assert.deepEqual(dup, { ok: false, error: 'duplicate_ref' });
  assert.equal((await rpc('admin_mark_paid', { p_checkout: idB, p_ref: 'another-ref' }, { ...STAFF, now })).ok, true);
  const list = await rpc('admin_customers', {}, { ...STAFF, now });
  const rows = Array.isArray(list) ? list : list.customers;
  const addrA = rows.find((r) => r.email === a.p.email).address, addrB = rows.find((r) => r.email === b.email).address;
  assert.ok(addrA.startsWith(a.p.address_line1 + ', Winnipeg'), addrA);
  assert.ok(addrB.startsWith('4B-' + b.address_line1), addrB);
  // Saturday after the Friday close: customers are ordering for Jan 12, the kitchen is cooking for Jan 5.
  const sat = await at('2027-01-02 12:00:00');
  assert.equal((await rpc('get_checkout_context', {}, { now: sat })).first_delivery_date, '2027-01-12');
  const dash = await rpc('admin_dashboard', {}, { ...STAFF, now: sat });
  assert.equal(dash.next_delivery_date, '2027-01-05');
  assert.equal(Number(dash.week.orders), 2);
});
