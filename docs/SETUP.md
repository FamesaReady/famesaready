# FAMESA Ready: going live

The platform has two parts.

| Part | Where it runs | What it is |
| --- | --- | --- |
| The website | Netlify | The `site` folder. Plain HTML, CSS and JavaScript. Drag and drop to upload. |
| The back end | Supabase | The database (all the rules: prices, the 24-spot cap, order windows), customer sign-in, and three small server functions for payment and email. |

The website holds no prices, dates or offer text of its own. It reads them from the database, so one edit in Admin changes every page.

## Where things stand (December 9, 2026)

Already done:

- **Website live**: https://famesaready.com (also reachable at https://famesaready.netlify.app; `www.famesaready.com` forwards to it), built by Netlify from the `main` branch of the GitHub repository `FamesaReady/famesaready`. Every page was opened there at phone and desktop width, a test waitlist sign-up went through (and was removed), and the old page addresses redirect to the new pages.
- **Supabase project created**: "FAMESA Ready", Canada (Central), address `https://nesuzpwxewpwiffzzlsy.supabase.co`.
- **Database loaded** (step 1): all tables, rules, starting settings and the January 2027 menu. The live database was compared with these files and matches.
- **Website connected** (step 3): `site/assets/js/config.js` holds the project address and its public key.
- **Three server functions deployed** (first half of step 4): `payments`, `payment-webhook`, `send-emails`.
- **Site address saved** in Admin, Settings, Brand (`site_url`), so emails and labels link to the live site.

Still to do, in this order:

1. Step 2a (DNS records are in; wait for Resend to show the domain verified and create an API key), then step 2: turn on sign-in by emailed code. **Until this is done nobody can sign in, including staff at `/admin/`.**
2. Step 4, second half: set the function secrets and the five-minute schedule.
3. Steps 6 to 8: first sign-in, payment choice, one real test run.

A Resend account exists with `famesa.catering` added (step 2a). No payment account has been created. Checkout is closed until a payment method is chosen in Admin, and no customer emails can go out until the Resend key is added.

To change the site from now on: merge the change into `main` on GitHub. Netlify rebuilds the live site by itself, usually within a minute.

One note on Netlify: on its free plan Netlify adds its own small badge script to every page. This site only allows scripts from its own files, so the browser blocks that badge. Pages and buttons are not affected; the only trace is one "blocked script" line in the browser's developer console.

## 1. Create the Supabase project (done)

This is already done for project `nesuzpwxewpwiffzzlsy`. The steps are kept here in case the project is ever rebuilt.

1. Create a project at supabase.com. Pick the **Canada (Central)** region so customer data stays in Canada.
2. Open **SQL Editor** and run the seven files in `supabase/migrations` in order, `0001_schema.sql` through `0007_january_2027_menu.sql`. The last one loads the January 2027 menu. Each must finish without an error before the next. (With the Supabase CLI: `supabase db push`.)
3. Open **Advisors, Security** and confirm there are no warnings about tables without row level security. Every table is locked; the website can only call the listed database functions. The advisor will list two kinds of notice that are intended here: tables with row level security and no policies (that is the lock), and functions the website is allowed to call.

## 2. Turn on sign-in by emailed code

Customers and staff sign in with a one-time code. There are no passwords.

1. **Authentication, Emails, Templates**: edit the **Magic Link** template so it shows the code, and do the same for **Confirm signup** (used the first time an address signs in):

   ```html
   <h2>Your FAMESA Ready sign-in code</h2>
   <p>Enter this code: <strong>{{ .Token }}</strong></p>
   <p>If you did not ask for it, ignore this email.</p>
   ```

2. **Authentication, URL Configuration**: set **Site URL** to the live website address, `https://famesaready.com`.
3. **Authentication, Emails, SMTP Settings**: turn on custom SMTP once step 2a is done. Sender email `anthony@famesa.catering`, sender name `FAMESA Ready`, host `smtp.resend.com`, port `465`, username `resend`, password: your Resend API key. Supabase's built-in sender is for testing only and allows very few emails an hour.

Staff are the addresses in the `staff` table. `anthony@famesa.catering` is added by the setup files. To add another:

```sql
insert into staff(email, name) values ('name@example.com', 'Name');
```

### 2a. Let Resend send as anthony@famesa.catering

Sign-in codes and customer emails go out through Resend, sent as `anthony@famesa.catering`. Resend has to be allowed to send for the `famesa.catering` domain.

**The DNS part is done (December 9, 2026).** `famesa.catering` was added in Resend (region `us-east-1`, return path `send`) and these three records were added in GoDaddy, **famesa.catering, DNS**. All three were checked from outside and are live:

| Type | Name | Value |
|---|---|---|
| TXT | `resend._domainkey` | the signing key Resend shows (starts `p=MIGfMA0GCSq`) |
| CNAME | `send` | `send.forge.rmta.net` |
| CNAME | `rsend` | `rsend.forge.rmta.net` |

Resend's optional receiving record (an MX on `@`) was **not** added and should stay that way: it would compete with the Microsoft 365 mailbox.

These existing records were left alone and must stay exactly as they are, or the mailbox stops working:

- MX `@` → `famesa-catering.mail.protection.outlook.com` (the Microsoft 365 mailbox)
- TXT `@` → `v=spf1 include:spf.em.secureserver.net include:secureserver.net -all`
- TXT `@` → `NETORG18414332.onmicrosoft.com`
- TXT `_dmarc` → `v=DMARC1; p=none; ...`
- CNAME `autodiscover` → `autodiscover.outlook.com`

Still to do:

1. In Resend, wait until all three records show **Verified** (press **Verify** again if any still says pending; it can take a few hours).
2. Create a Resend API key. It is used twice: as the SMTP password in step 2 point 3, and as the `RESEND_API_KEY` secret in step 4.

## 3. Connect the website (done)

Already filled in for the live project. For reference:

Open `site/assets/js/config.js` and fill in the two values from **Project Settings, API Keys**:

```js
window.FAMESA_CONFIG = {
  SUPABASE_URL: "https://your-project-ref.supabase.co",
  SUPABASE_KEY: "sb_publishable_..."
};
```

Both are public values. Never put a secret key (`sb_secret_...`) in any file inside `site`.

## 4. Deploy the three server functions

The three functions are already deployed. What remains in this step is the secrets and the schedule, below. To redeploy after a code change, with the Supabase CLI (full detail in `supabase/functions/README.md`):

```bash
supabase functions deploy payments --no-verify-jwt
```

```bash
supabase functions deploy payment-webhook --no-verify-jwt
```

```bash
supabase functions deploy send-emails --no-verify-jwt
```

Then set the secrets the README lists: `SITE_URL`, `SITE_ORIGIN`, `CRON_SECRET`, and when you are ready `RESEND_API_KEY`, `EMAIL_FROM`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Set `EMAIL_FROM` to `FAMESA Ready <anthony@famesa.catering>` (it works once step 2a is verified). Replies go to the support email in Admin, Settings, which is the same address.

Schedule `send-emails` every five minutes (the SQL snippet is in the README). It opens and closes order windows on time, sends the reminders and unlocks credits.

## 5. The website on Netlify (done)

The live site is https://famesaready.com (the Netlify address https://famesaready.netlify.app still works). Netlify is linked to the GitHub repository `FamesaReady/famesaready` and publishes the `site` folder from the `main` branch (set in `netlify.toml`). Merging into `main` updates the live site.

The domain `famesaready.com` is connected in Netlify (**Domain management**) and **Admin, Settings, Brand, site_url** is already set to `https://famesaready.com`, so links in emails and on labels use it. Use the same address for the Supabase **Site URL** (step 2) and, if you set them, the `SITE_URL` and `SITE_ORIGIN` secrets (step 4).

**Email.** One address is used for everything: `anthony@famesa.catering`. It is the contact address on the site and on labels, the staff sign-in, the address customer emails are sent from, and where replies arrive. `famesaready.com` has no mailbox and needs no mail records. Step 2a below sets up the sending.

Without GitHub, the site can also be uploaded by hand: drag the `site` folder (the one with `index.html` directly inside it) onto app.netlify.com/drop.

## 6. First sign-in and the launch checklist

1. Open `/admin/` on the live site and sign in with a staff email.
2. The Dashboard shows a launch checklist. Checkout stays closed until a payment gateway is chosen, so the site is safe to publish before then: visitors see the offer and can join the waitlist.
3. In the Menu editor, open January 2027. The eight dishes are already there and announced on the public menu page. Add ingredients, allergens, eat-first guidance and best-before days to each, then publish. Publishing is what lets customers pick meals.
4. Write the three guides (Settings, Guides). The guides email is held until all three have text, so nobody receives an empty guide.

## 7. Choosing how customers pay

Set in **Admin, Settings, Payment**:

| Setting | What customers see | Notes |
| --- | --- | --- |
| `not_configured` | "Ordering opens shortly" and the waitlist | The default. |
| `manual` | Order is saved, spot held for 24 hours, your payment instructions shown (for example e-Transfer) | You mark each order paid in Admin. The spot counts only once marked paid. |
| `stripe` | Stripe's hosted card page | Needs the two Stripe secrets and the webhook. Test in Stripe test mode first. |

Any other gateway can be added as one adapter in `supabase/functions/_shared/gateways.ts` without touching the website or the database rules.

## 8. Before opening checkout: one real test run

These parts follow the published APIs and pass offline tests, but have not yet been run against live accounts:

- A Stripe test-mode payment end to end, including the webhook.
- A real email through Resend, for each of the ten templates.
- A real label printed on the Brother QL-800 with 62 mm tape.
- Sign-in by emailed code on the real Supabase project.

Do one full Founding 24 purchase in test mode, then check Admin: the customer, four Tuesdays of orders, the payment, the locked $250 credit and the queued emails should all be there.

## Running it on your own computer (for a developer)

Needs Node 20+ and PostgreSQL 16.

```bash
npm install
```

```bash
npm run db:reset
```

```bash
npm run dev
```

The local server stands in for Supabase. The sign-in code is always `123456`.

Tests:

```bash
npm run test:db
```

```bash
npm run test:e2e
```

```bash
npm run test:admin
```
