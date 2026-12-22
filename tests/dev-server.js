// Local stand-in for Supabase so the site can be run and tested on one machine:
// static files + /rest/v1/rpc (real SQL functions in the local test database)
// + a stub of email-code sign-in (the code is always 123456) + stub payment and waitlist functions.
// It is for development and testing only. Production uses a real Supabase project.
const http = require('http');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { rpc, sql, userFor } = require('./lib');

const PORT = Number(process.env.PORT || 8787);
const SECRET = 'local-test-secret';
const ROOT = path.join(__dirname, '..', 'site');
const ORIGIN = `http://localhost:${PORT}`;
const ANON = jwt.sign({ role: 'anon' }, SECRET);
let testNow = process.env.TEST_NOW || '';
const sent = [];   // sign-in codes "sent"
const passwords = {};   // passwords set during a test run, by email
const SQUARE_HOOK = 'https://example.supabase.co/functions/v1/payment-webhook';
// What the Square connection check answers during a test run. POST /__test/square replaces it.
let squareReply = { environment: 'production', access_token_set: false, location_id_set: false, webhook_key_set: false, webhook_url: SQUARE_HOOK, location: null,
  problems: ['The Square access token (SQUARE_ACCESS_TOKEN) is not saved yet.', 'The Square webhook signature key (SQUARE_WEBHOOK_SIGNATURE_KEY) is not saved yet. Without it, paid orders are not confirmed.'], ready: false };
const mail = [];   // waitlist verification emails "sent": { to, link }
let mailerDown = false;

// Serve pages with the same Content-Security-Policy Netlify will send (site/_headers), so tests catch anything it would block.
const CSP = ((fs.existsSync(path.join(ROOT, '_headers')) ? fs.readFileSync(path.join(ROOT, '_headers'), 'utf8') : '').match(/Content-Security-Policy:\s*(.+)/) || [])[1] || '';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };
const body = (req) => new Promise((res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch { res({}); } }); });
const send = (res, status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', ...headers }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
const claimsOf = (req) => { try { return jwt.verify((req.headers.authorization || '').replace(/^Bearer /, ''), SECRET); } catch { return { role: 'anon' }; } };
async function session(email) {
  const sub = await userFor(email);
  const user = { id: sub, aud: 'authenticated', role: 'authenticated', email, email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const access_token = jwt.sign({ sub, email, role: 'authenticated', aud: 'authenticated' }, SECRET, { expiresIn: 3600 });
  return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: jwt.sign({ email, r: 1 }, SECRET), user };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  const p = url.pathname;
  try {
    if (req.method === 'OPTIONS') return send(res, 204);
    if (p === '/assets/js/config.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(`window.FAMESA_CONFIG = { SUPABASE_URL: "${ORIGIN}", SUPABASE_KEY: "${ANON}" };`);
    }
    if (p.startsWith('/rest/v1/rpc/')) {
      const c = claimsOf(req);
      try {
        const out = await rpc(p.split('/').pop(), await body(req), { role: c.role === 'authenticated' ? 'authenticated' : 'anon', email: c.email, now: testNow, ip: '127.0.0.1' });
        return send(res, 200, out);
      } catch (e) {
        return send(res, e.status || (e.code === '42501' ? 403 : 400), { code: e.code || 'ERR', message: e.message, details: null, hint: null });
      }
    }
    if (p === '/auth/v1/otp') { const b = await body(req); sent.push(b.email); return send(res, 200, {}); }
    if (p === '/auth/v1/verify') {
      const b = await body(req);
      if (b.token !== '123456') return send(res, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      return send(res, 200, await session(b.email.toLowerCase()));
    }
    if (p === '/auth/v1/token') {
      const b = await body(req);
      if (url.searchParams.get('grant_type') === 'password') {
        // Test stand-in for password sign-in: one fixed password, or one set through PUT /auth/v1/user.
        const want = passwords[String(b.email).toLowerCase()] || 'correct-test-password';
        if (b.password !== want) return send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return send(res, 200, await session(String(b.email).toLowerCase()));
      }
      try { return send(res, 200, await session(jwt.verify(b.refresh_token, SECRET).email)); } catch { return send(res, 400, { error: 'invalid_grant' }); }
    }
    if (p === '/auth/v1/user' && req.method === 'PUT') {
      const c = claimsOf(req); if (!c.sub) return send(res, 401, { msg: 'no session' });
      const b = await body(req); if (b.password) passwords[c.email] = b.password;
      return send(res, 200, (await session(c.email)).user);
    }
    if (p === '/auth/v1/user') { const c = claimsOf(req); return c.sub ? send(res, 200, (await session(c.email)).user) : send(res, 401, { msg: 'no session' }); }
    if (p === '/auth/v1/logout') return send(res, 204);

    // Stub of the `payments` edge function. "test_card" imitates a hosted card page.
    if (p === '/functions/v1/payments') {
      const b = await body(req);
      if (b.action === 'square_status') {   // stand-in for the staff-only Square connection check
        const c = claimsOf(req);
        const staff = c.email ? (await sql(`select 1 from staff where lower(email) = lower($1)`, [c.email])).length === 1 : false;
        if (!staff) return send(res, 403, { ok: false, error: 'not_authorized' });
        return send(res, 200, { ok: true, square: squareReply });
      }
      const co = await rpc('get_checkout', { p_token: b.token }, { role: 'service_role', now: testNow });
      if (!co.ok || co.checkout.status !== 'open') return send(res, 400, { error: 'checkout_not_open' });
      const pay = (await sql(`select value from settings where key = 'payment'`))[0].value;
      if (pay.gateway === 'manual') return send(res, 200, { mode: 'manual', instructions: pay.manual_instructions });
      if (pay.gateway === 'test_card') return send(res, 200, { mode: 'redirect', url: `${ORIGIN}/__test/pay?token=${b.token}` });
      return send(res, 400, { error: 'gateway_not_configured' });
    }
    if (p === '/__test/pay') {   // the "hosted payment page": confirms like a webhook, then returns
      const token = url.searchParams.get('token');
      const co = await rpc('get_checkout', { p_token: token }, { role: 'service_role', now: testNow });
      await rpc('confirm_payment', { p_token: token, p_gateway: 'test_card', p_ref: 'test_' + token.slice(0, 8), p_amount_cents: co.checkout.total_cents }, { role: 'service_role', now: testNow });
      res.writeHead(302, { location: `/checkout.html?token=${token}&paid=1` });
      return res.end();
    }
    // Stub of the `waitlist` edge function: same database call, and the email lands in `mail`
    // (read it at /__test/mail). The real function sends it through Resend.
    if (p === '/functions/v1/waitlist') {
      const b = await body(req);
      const str = (v, n) => (typeof v === 'string' ? v : '').trim().slice(0, n);
      if (str(b.hp, 200)) return send(res, 200, { ok: true, state: 'check_email' });
      const details = { name: str(b.name, 200), email: str(b.email, 320).toLowerCase(), phone: str(b.phone, 60), plan_interest: str(b.plan_interest, 80), reason: str(b.reason, 80) };
      if (details.name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(details.email)) return send(res, 200, { ok: false, error: 'invalid_details' });
      if (mailerDown) return send(res, 503, { ok: false, error: 'email_not_ready' });
      const r = await rpc('waitlist_signup', { p: details, p_ip: req.headers['x-test-ip'] || '127.0.0.1' }, { role: 'service_role', now: testNow });
      if (!r.ok) return send(res, 200, { ok: false, error: r.error });
      if (r.send) mail.push({ to: r.email, link: `${ORIGIN}/waitlist.html?confirm=${r.token}` });
      return send(res, 200, { ok: true, state: 'check_email' });
    }
    if (p === '/__test/square') { squareReply = await body(req); return send(res, 200, { ok: true }); }
    if (p === '/__test/mail') return send(res, 200, mail);
    if (p === '/__test/mailer') { mailerDown = !!(await body(req)).down; return send(res, 200, { down: mailerDown }); }
    if (p === '/__test/now') { testNow = (await body(req)).now || ''; return send(res, 200, { now: testNow }); }

    let file = path.join(ROOT, decodeURIComponent(p === '/' ? '/index.html' : p));
    if (!file.startsWith(ROOT)) return send(res, 403, {});
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
    if (!fs.existsSync(file)) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end(fs.existsSync(path.join(ROOT, '404.html')) ? fs.readFileSync(path.join(ROOT, '404.html')) : 'Not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store', ...(CSP ? { 'content-security-policy': CSP } : {}) });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    send(res, 500, { message: e.message });
  }
}).listen(PORT, () => console.log(`FAMESA Ready dev server: ${ORIGIN}  (sign-in code is 123456)`));
