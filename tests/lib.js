// Shared helpers for the local test database: call functions the way Supabase's API would
// (as the anon, authenticated or service role, with a signed-in email), plus a test clock.
const { Pool } = require('pg');
const DB = process.env.TEST_DB || 'famesa_test';
const api = new Pool({ host: '127.0.0.1', database: DB, user: 'famesa_api', password: 'local-test-only', max: 10 });
const admin = new Pool({ host: '127.0.0.1', database: DB, user: 'famesa_admin', password: 'local-test-only', max: 4 });

const sigCache = new Map();
async function signature(fn) {
  if (!sigCache.has(fn)) {
    const r = await admin.query(
      `select coalesce(proargnames, '{}') as names,
              (select coalesce(array_agg(t::regtype::text order by ord), '{}') from unnest(proargtypes) with ordinality x(t, ord)) as types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and proname = $1`, [fn]);
    if (!r.rows.length) throw Object.assign(new Error('no such function ' + fn), { status: 404 });
    sigCache.set(fn, r.rows[0]);
  }
  return sigCache.get(fn);
}

async function userFor(email) {
  const r = await admin.query(
    `insert into auth.users(email, email_confirmed_at) values ($1, now())
     on conflict (email) do update set email_confirmed_at = now() returning id`, [email.toLowerCase()]);
  return r.rows[0].id;
}

// opts: { role: 'anon' | 'authenticated' | 'service_role', email, now, ip }
async function rpc(fn, args = {}, opts = {}) {
  const sig = await signature(fn);
  const role = opts.role || (opts.email ? 'authenticated' : 'anon');
  let claims = { role };
  if (opts.email) claims = { role, email: opts.email.toLowerCase(), sub: await userFor(opts.email) };
  const params = [], parts = [];
  for (const [k, v] of Object.entries(args)) {
    const i = sig.names.indexOf(k);
    if (i < 0) throw Object.assign(new Error(`unknown argument ${k} for ${fn}`), { status: 400 });
    const type = sig.types[i];
    params.push(v === null || v === undefined ? null : (type === 'jsonb' || type === 'json') ? JSON.stringify(v) : v);
    parts.push(`"${k}" := $${params.length}::${type}`);
  }
  const c = await api.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('app.now', $2, true),
                          set_config('request.headers', $3, true)`,
      [JSON.stringify(claims), opts.now || process.env.TEST_NOW || '', JSON.stringify({ 'x-forwarded-for': opts.ip || '10.0.0.' + Math.floor(Math.random() * 250) })]);
    const r = await c.query(`select public."${fn}"(${parts.join(', ')}) as result`, params);
    await c.query('commit');
    return r.rows[0].result;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

const sql = (text, params) => admin.query(text, params).then(r => r.rows);
async function setSetting(key, patch) {
  await sql(`update settings set value = value || $2::jsonb where key = $1`, [key, JSON.stringify(patch)]);
}
async function close() { await api.end(); await admin.end(); }

module.exports = { rpc, sql, setSetting, userFor, close, api, admin };
