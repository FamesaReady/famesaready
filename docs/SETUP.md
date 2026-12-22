# FAMESA Ready: going live

The platform has two parts.

| Part | Where it runs | What it is |
| --- | --- | --- |
| The website | Netlify | The `site` folder. Plain HTML, CSS and JavaScript. Drag and drop to upload. |
| The back end | Supabase | The database (all the rules: prices, the 24-spot cap, order windows), customer sign-in, and four small server functions for payment, email and the waitlist. |

The website holds no prices, dates or offer text of its own. It reads them from the database, so one edit in Admin changes every page.

## Where things stand (December 10, 2026)

Already done:

- **Website live**: https://famesaready.com (also reachable at https://famesaready.netlify.app; `www.famesaready.com` forwards to it), built by Netlify from the `main` branch of the GitHub repository `FamesaReady/famesaready`. Every page was opened there at phone and desktop width, a test waitlist sign-up went through (and was removed), and the old page addresses redirect to the new pages.
- **Supabase project created**: "FAMESA Ready", Canada (Central), address `https://nesuzpwxewpwiffzzlsy.supabase.co`. It now sits in the Supabase organization "FAMESA" (owner `anthony@famesa.catering`); the address, keys and data did not change with the move.
- **Database loaded** (step 1): all tables, rules, starting settings and the January 2027 menu, from files `0001` to `0017`. That includes waitlist email verification (step 4a, tested with a real sign-up), the private Founding 24 spot count (step 4b) and the secret for the five-minute schedule.
- **Website connected** (step 3): `site/assets/js/config.js` holds the project address and its public key.
- **Four server functions deployed** (step 4): `payments`, `payment-webhook`, `send-emails`, `waitlist`.
- **Email sending set up**: the Resend key is saved as the `RESEND_API_KEY` function secret, and a real waitlist confirmation email arrived at `anthony@famesa.catering`.
- **Five-minute schedule running** (step 4): the database calls `send-emails` every five minutes. It opens and closes order windows, queues reminders and sends queued emails.
- **Sign-in by emailed code works** on the live project (one test address has signed in). The staff address has not signed in at `/admin/` yet.
- **Site address saved** in Admin, Settings, Brand (`site_url`), so emails and labels link to the live site.

Still to do, in this order:

1. Step 6: sign in at `/admin/` with `anthony@famesa.catering`, publish the January 2027 menu (dish names are enough to publish; ingredients, allergens, eat-first and best-before can be added before or after), and write the three guides.
2. Step 7: open checkout. e-Transfer was chosen on December 12, 2026 and the payment instructions customers see are already saved. Checkout stays closed until the gateway in Admin, Settings, Payment is switched from "Not chosen yet" to "Manual: staff confirm each payment".
3. Step 8: one real test purchase.

Until step 2 is done visitors see the offer and can join the waitlist, but cannot order. No payment account has been created.

To change the site from now on: merge the change into `main` on GitHub. Netlify rebuilds the live site by itself, usually within a minute.

One note on Netlify: on its free plan Netlify adds its own small badge script to every page. This site only allows scripts from its own files, so the browser blocks that badge. Pages and buttons are not affected; the only trace is one "blocked script" line in the browser's developer console.

## 1. Create the Supabase project (done)

This is already done for project `nesuzpwxewpwiffzzlsy`. The steps are kept here in case the project is ever rebuilt.

1. Create a project at supabase.com. Pick the **Canada (Central)** region so customer data stays in Canada.
2. Open **SQL Editor** and run the files in `supabase/migrations` in order, `0001_schema.sql` through `0012_publish_with_names.sql`. `0007` loads the January 2027 menu; `0008` and `0009` add email verification to the waitlist (step 4a); `0010` keeps the Founding 24 spot count out of public view (step 4b); `0011` makes the secret for the five-minute schedule (step 4). Each must finish without an error before the next. (With the Supabase CLI: `supabase db push`.)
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

**Staff password (so Admin does not depend on the emailed code).** Staff can sign in at `/admin/` with their email and a password, or ask for a one-time code by email. To give a staff member a password the first time:

1. In Supabase, open **Authentication, Users, Add user, Create new user**.
2. Enter the staff email (for example `anthony@famesa.catering`) and a password of at least 12 characters. Tick **Auto Confirm User**. Create the user.
3. Sign in at `/admin/` with that email and password.
4. In **Admin, Settings, Your sign-in password**, the staff member can change it to one only they know.

If the address already appears in the Users list, open it and use **Reset password** or delete it and add it again as above. A password only signs someone in; Admin still opens only for addresses in the `staff` table. Keep **Confirm email** switched on (Authentication, Sign In / Providers, Email) so nobody can register a staff address they do not own. Never write a password in this repository or in a chat.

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

Resend showed the domain and all three records as **Verified** on December 9, 2026.

The Resend API key has been created (permission **Sending access**, domain `famesa.catering`) and is in use in two places: as the SMTP password in step 2 point 3, and as the `RESEND_API_KEY` function secret (steps 4 and 4a). If it is ever replaced, change it in both. Never put it in a file in this repository or in the website folder.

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

## 4. Deploy the server functions

All four functions (`payments`, `payment-webhook`, `send-emails`, `waitlist`) are deployed, and the schedule is running. To redeploy after a code change, with the Supabase CLI (full detail in `supabase/functions/README.md`):

```bash
supabase functions deploy payments --no-verify-jwt
```

```bash
supabase functions deploy payment-webhook --no-verify-jwt
```

```bash
supabase functions deploy send-emails --no-verify-jwt
```

The secrets (full list in the README): `RESEND_API_KEY` is set. `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are needed only if customers pay by card (step 7). `CRON_SECRET` is no longer needed. `SITE_URL` and `SITE_ORIGIN` are optional. `EMAIL_FROM` is optional too: without it emails are sent from the brand name and support email in Admin, Settings, which is `FAMESA Ready <anthony@famesa.catering>`. Replies go to that same address.

`send-emails` is scheduled every five minutes (done; the SQL is in the README for a rebuild). It opens and closes order windows on time, sends the reminders and unlocks credits. The schedule uses a secret the database made for itself (file `0011_scheduler_secret.sql`), so nothing has to be pasted.

## 4a. Waitlist with email verification (done)

All six steps below were done on December 9 and 10, 2026. They are kept for a rebuild.

People who fill in the waitlist form get an email with a link. They are on the waitlist only after they open it. Until then they show in **Admin, Waitlist** under "Not confirmed yet" and are not counted, not given a position and cannot be sent a spot-open notice.

The parts: database files `0008` and `0009`, the `waitlist` server function, and the waitlist page. Do the steps in this order so the form on the live site never stops working:

1. **Run `supabase/migrations/0008_waitlist_double_opt_in.sql`** in the Supabase **SQL Editor**. The live site keeps working after this step.
2. **Deploy the `waitlist` function**:

   ```bash
   supabase functions deploy waitlist --no-verify-jwt
   ```

3. **Add the one secret it needs.** Supabase dashboard, project **FAMESA Ready**, **Edge Functions**, **Secrets** (`https://supabase.com/dashboard/project/nesuzpwxewpwiffzzlsy/functions/secrets`). Add a secret named `RESEND_API_KEY` and paste the Resend API key as its value. Nothing else has to be pasted: the sender (`FAMESA Ready <anthony@famesa.catering>`), the reply address and the site address (`https://famesaready.com`) are read from Admin, Settings.
4. **Publish the new waitlist page** by merging the change into `main`. Netlify updates the site within a minute.
5. **Test it** with a real address of your own: fill in the form at `https://famesaready.com/waitlist.html`, open the email, choose "Confirm my email", and check you appear in **Admin, Waitlist** with a position.
6. **Run `supabase/migrations/0009_waitlist_retire_direct_join.sql`**. It removes the old one-step sign-up, so the emailed link is the only way onto the list. Run it only after step 4.

Anyone who joined the waitlist before step 1 never confirmed an address, so step 1 moves them to "Not confirmed yet". They stay in the table. They join the list when they fill in the form again and open the link.

Limits, so the form cannot be used to send a flood of email from `anthony@famesa.catering`: 6 sign-ups an hour from one network address, one email a minute and 3 a day to one email address, and 80 verification emails a day in total. These numbers are in `0008_waitlist_double_opt_in.sql`.

## 4b. The Founding 24 spot count is private

Visitors are not shown how many Founding 24 spots are left. The home page, the order bar and checkout say when the offer ends ("Ends December 27, 2026, or when all 24 spots are taken") and, once it has closed, that it is closed. The count is in **Admin, Dashboard** only.

The limit is still enforced on the server: checkout refuses a Founding 24 order once the last spot is paid for, and the offer page switches to closed.

Database file `0010_hide_founding_spot_count.sql` removes the count from the data the public pages load, so it cannot be read from the browser or the API either. This is live (December 10, 2026). For a rebuild, go live in this order, so no visitor sees a broken counter:

1. **Publish the site change** by merging it into `main`. The new pages no longer use the count.
2. **Wait 15 minutes.** Browsers keep the site's scripts for up to 10 minutes.
3. **Run `supabase/migrations/0010_hide_founding_spot_count.sql`** in the Supabase **SQL Editor**.

What a visitor can still work out: the limit itself (24, part of the offer), whether the offer is open, and, by trying to check out when the last spots are all being paid for, that it is nearly full. A paying Founding 24 member sees their own member number in their confirmation and account.

## 5. The website on Netlify (done)

The live site is https://famesaready.com (the Netlify address https://famesaready.netlify.app still works). Netlify is linked to the GitHub repository `FamesaReady/famesaready` and publishes the `site` folder from the `main` branch (set in `netlify.toml`). Merging into `main` updates the live site.

The domain `famesaready.com` is connected in Netlify (**Domain management**) and **Admin, Settings, Brand, site_url** is already set to `https://famesaready.com`, so links in emails and on labels use it. Use the same address for the Supabase **Site URL** (step 2) and, if you set them, the `SITE_URL` and `SITE_ORIGIN` secrets (step 4).

**Email.** One address is used for everything: `anthony@famesa.catering`. It is the contact address on the site and on labels, the staff sign-in, the address customer emails are sent from, and where replies arrive. `famesaready.com` has no mailbox and needs no mail records. Step 2a below sets up the sending.

Without GitHub, the site can also be uploaded by hand: drag the `site` folder (the one with `index.html` directly inside it) onto app.netlify.com/drop.

## 6. First sign-in and the launch checklist

1. Open `/admin/` on the live site and sign in with a staff email.
2. The Dashboard shows a launch checklist. Checkout stays closed until a payment gateway is chosen, so the site is safe to publish before then: visitors see the offer and can join the waitlist.
3. In the Menu editor, open January 2027. The eight dishes are already there and announced on the public menu page. Publish when you want meal picking to open. A name in every slot is all that publishing needs (file `0012`). Ingredients, allergens, eat-first guidance and best-before days can be added to each dish at any time; until a dish has its allergens declared, customers see "Allergens: not listed for this dish. If you have a food allergy, ask us before you order." Labels still need ingredients and best-before days before they print cleanly. Publishing is what lets customers pick meals.
4. Write the three guides (Settings, Guides). The guides email is held until all three have text, so nobody receives an empty guide.

## 7. Choosing how customers pay

Set in **Admin, Settings, Payment**:

| Setting | What customers see | Notes |
| --- | --- | --- |
| `not_configured` | "Ordering opens shortly" and the waitlist | The default. |
| `manual` | Order is saved, spot held for 24 hours, your payment instructions shown (for example e-Transfer) | You mark each order paid in Admin. The spot counts only once marked paid. |
| `square` | Square's hosted card page | Card payments into your own Square account. Needs the Square values below. |
| `stripe` | Stripe's hosted card page | Needs the two Stripe secrets and the webhook. Test in Stripe test mode first. |

Any other gateway can be added as one adapter in `supabase/functions/_shared/gateways.ts` without touching the website or the database rules.

### Connecting your Square account

Card payments are taken on Square's own payment page and land in your Square balance like any other Square sale. The site never sees a card number. You need your Square login and the Supabase login. Allow about 15 minutes.

1. Sign in at `developer.squareup.com` with your Square account. Create an application and name it, for example, `FAMESA Ready website`.
2. Open the application, choose **Production** at the top, and open **Credentials**. Copy the **Access token**.
3. Open **Webhooks, Subscriptions** (still on Production) and add a subscription:
   - **URL**: the webhook address shown in Admin, Settings, Square account. For this project it is `https://nesuzpwxewpwiffzzlsy.supabase.co/functions/v1/payment-webhook`. It must be typed exactly, with no slash at the end.
   - **Events**: tick `payment.created` and `payment.updated`.
   - Save, then copy the subscription's **Signature key**.
4. In Supabase, open **Edge Functions, Secrets** and add:

   | Name | Value |
   | --- | --- |
   | `SQUARE_ACCESS_TOKEN` | the access token from point 2 |
   | `SQUARE_WEBHOOK_SIGNATURE_KEY` | the signature key from point 3 |
   | `SQUARE_LOCATION_ID` | optional. Only if you have more than one Square location and want a particular one. Without it, your main location is used. |

5. In **Admin, Settings, Square account**, press **Check Square connection**. It should show your business name, CAD, card payments switched on, and both keys saved. It lists anything still missing.
6. In **Admin, Settings, Payment gateway**, choose **Square (card)** and save. Checkout now sends customers to Square to pay.
7. Place one real order yourself and pay by card. Within a minute it should show as paid in Admin, Payments, and the confirmation email should arrive. Refund yourself from the Square Dashboard afterwards.

To rehearse without real money first: use the **Sandbox** access token and a Sandbox webhook subscription instead, and add the secret `SQUARE_ENVIRONMENT` with the value `sandbox`. Pay with one of Square's sandbox test cards. Remove `SQUARE_ENVIRONMENT` and swap in the Production values when you are done.

What to know:

- **One payment per order.** Founding 24 is charged in full. A regular plan is charged its first week. Square does not charge the following weeks by itself; record those in Admin, Customers, as with e-Transfer.
- **Refunds** are made in the Square Dashboard. Admin lists any payment that needs one (Payments, "needs refund").
- **Other Square sales are left alone.** Sales at the till or by invoice reach the same webhook and are ignored.
- **Never paste the access token or signature key into a file in this repository, the website folder, an email or a chat.** They belong only in Supabase secrets.

## 8. Before opening checkout: one real test run

These parts follow the published APIs and pass offline tests, but have not yet been run against live accounts:

- A card payment end to end, including the webhook, through Square (or Stripe in test mode).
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
