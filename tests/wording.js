// Acceptance item 12: none of the removed wording may appear anywhere a customer can read.
// Scans the site folder, the email templates and the seeded settings text.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const BANNED = [/fast win/i, /first access/i, /free dessert/i, /first pick of/i, /\bpause\b/i, /\bskip (a|your|the) (week|delivery)/i, /pause or skip/i,
  /anchor dish/i, /chef'?s? special/i, /money[- ]back/i, /promo code/i, /gift card/i, /refer a friend/i, /—/];
const SCAN = ['site', 'supabase/functions/_shared/emails.ts', 'supabase/migrations/0005_seed.sql', 'supabase/migrations/0007_january_2027_menu.sql'];
const SKIP = /vendor|\.png$|\.jpg$|\.ico$/;
const ALLOW = [/skip-link/, /Skip to content/, /skip locked/];   // accessibility link and SQL keyword, not offer wording
let problems = 0, files = 0;
function walk(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) return fs.readdirSync(p).forEach((f) => walk(path.join(p, f)));
  if (SKIP.test(p)) return;
  files += 1;
  fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
    if (ALLOW.some((a) => a.test(line))) return;
    for (const b of BANNED) if (b.test(line)) { problems += 1; console.log(`${path.relative(ROOT, p)}:${i + 1}  ${b}  ${line.trim().slice(0, 120)}`); }
  });
}
SCAN.forEach((s) => walk(path.join(ROOT, s)));
console.log(`${files} files scanned, ${problems} problems`);
process.exit(problems ? 1 : 0);
