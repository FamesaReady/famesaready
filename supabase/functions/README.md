# FAMESA Ready: Edge Functions

Four Supabase Edge Functions sit between the static site, the database and the outside services.

| Function | Called by | What it does |
| --- | --- | --- |
| `payments` | The checkout page (browser) | Takes a checkout token, loads the order from the database, and starts payment with the gateway chosen in Admin. Amounts come only from the database. |
| `payment-webhook` | Stripe | Verifies Stripe's signature, then records the payment, weekly renewal or failed charge in the database. |
| `send-emails` | A 5-minute schedule | Runs the scheduled tasks (order window opens and closes, reminders), then sends queued emails through Resend. |
| `waitlist` | The waitlist page (browser) | Stores a waitlist sign-up as unconfirmed and emails the verification link through Resend. The person joins the list only when they open the link. |

All database work goes through the SQL functions in `supabase/migrations`. These functions never write to tables directly, apart from reading the `payment` row in `settings`.

**Status: the Stripe adapter and the Resend sender have not been run against a live Stripe or Resend account.** They are covered by offline tests with a stand-in for the network, and they follow the published APIs, but nobody has yet taken a real test-mode payment or sent a real email with this code. Do a full test-mode run (steps at the bottom) before opening checkout.

## Files

```
_shared/db.ts                service-role database client, CORS and JSON helpers
_shared/format.ts            money, dates, Winnipeg time, {placeholder} filling
_shared/emails.ts            the ten queued email templates and the waitlist verification email
_shared/gateways.ts          payment adapters: manual, square, stripe
_shared/square.ts            Square payment page, webhook signature check, webhook events, connection check
_shared/stripe-signature.ts  Stripe webhook signature check (Web Crypto)
_shared/stripe-events.ts     what each Stripe event does in the database
_shared/mailer.ts            Resend sender, and the default sender address
_shared/waitlist.ts          waitlist sign-up: checks, database call, verification email
payments/index.ts            POST {token} -> manual instructions or a redirect URL; staff-only Square connection check
payment-webhook/index.ts     Stripe and Square webhook endpoint
send-emails/index.ts         scheduled task runner and email sender
waitlist/index.ts            POST {name, email, ...} -> emails the verification link
_tests/                      offline tests and fixtures taken from the real SQL
```

## Secrets (environment variables)

`SUPABASE_URL` and the server key (`SUPABASE_SECRET_KEYS` on current projects, `SUPABASE_SERVICE_ROLE_KEY` on older ones) are provided by Supabase to every function. You do not set them.

| Variable | Used by | Required | Notes |
| --- | --- | --- | --- |
| `SITE_ORIGIN` | `payments` | Recommended | The site address allowed to call `payments` from a browser, for example `https://ready.example.com`. Defaults to `*`. |
| `SITE_URL` | `payments`, `send-emails`, `waitlist` | Recommended | Used to build the return link after payment and the links in emails, when `brand.site_url` is empty in settings. No trailing slash needed. If neither is set, `payments` falls back to the page's own address and emails go out without link buttons. |
| `SQUARE_ACCESS_TOKEN` | `payments` | Only when the gateway is `square` | The access token of the owner's Square application (Production, or Sandbox for a rehearsal). |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | `payment-webhook` | Only when the gateway is `square` | The signature key of the Square webhook subscription. Without it every Square webhook is refused, so paid orders are not confirmed. |
| `SQUARE_LOCATION_ID` | `payments` | Optional | The Square location that takes the money. Unset: the account's main location. |
| `SQUARE_ENVIRONMENT` | `payments` | Optional | `sandbox` for test payments. Unset or anything else: production. |
| `SQUARE_WEBHOOK_URL` | `payments`, `payment-webhook` | Optional | The webhook address exactly as saved in Square. Unset: `SUPABASE_URL` + `/functions/v1/payment-webhook`. |
| `SQUARE_VERSION` | `payments` | Optional | A `Square-Version` header value. Unset: the Square application's own API version. |
| `STRIPE_SECRET_KEY` | `payments` | Only when the gateway is `stripe` | Use a test key (`sk_test_...`) until the test run passes. |
| `STRIPE_WEBHOOK_SECRET` | `payment-webhook` | Only when the gateway is `stripe` | The signing secret (`whsec_...`) of the webhook endpoint. Without it every webhook is refused. |
| `CRON_SECRET` | `send-emails` | No | Not needed with the schedule below, which uses a secret the database makes for itself. Set it only to call `send-emails` from somewhere else: that caller must send the same value in the `x-cron-secret` header. |
| `RESEND_API_KEY` | `send-emails`, `waitlist` | To send email | The only secret the waitlist needs. Without it queued emails wait in the queue, and the waitlist form tells visitors it cannot send the confirmation email and stores nothing. |
| `EMAIL_FROM` | `send-emails`, `waitlist` | Optional | The sender. When it is not set, the sender is the brand name and support email from Admin, Settings: `FAMESA Ready <anthony@famesa.catering>`. Either way the domain must be verified in Resend (docs/SETUP.md, step 2a). |
| `EMAIL_REPLY_TO` | `send-emails`, `waitlist` | Optional | Defaults to the support email in settings. |

Set them with the Supabase CLI:

```bash
supabase secrets set SITE_ORIGIN=https://ready.example.com SITE_URL=https://ready.example.com
```

```bash
supabase secrets set CRON_SECRET=replace-with-a-long-random-string
```

```bash
supabase secrets set RESEND_API_KEY=re_xxx
```

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_test_xxx STRIPE_WEBHOOK_SECRET=whsec_xxx
```

## Deploy

```bash
supabase functions deploy payments --no-verify-jwt
```

```bash
supabase functions deploy payment-webhook --no-verify-jwt
```

```bash
supabase functions deploy send-emails --no-verify-jwt
```

```bash
supabase functions deploy waitlist --no-verify-jwt
```

All four are deployed with `--no-verify-jwt` (also set in `supabase/config.toml`). Supabase's built-in check only understands the older JWT-style keys, and the site uses the newer publishable key. Each function has its own check instead:

- `payments` acts only on a checkout token, a long random value that only the customer's browser holds. Amounts always come from the database.
- `payment-webhook` checks Stripe's signature.
- `send-emails` checks the `x-cron-secret` header: against the secret the database made for its own schedule (`cron_secret_ok`, file `0011`), or against `CRON_SECRET` when one is set. Anything else gets `401`.
- `waitlist` is open to visitors by design. It only stores an unconfirmed sign-up and emails one link, and the database limits how often (see below).

## Payment gateway

The gateway is the `gateway` value in the `payment` settings row, set in Admin. It is an open decision, so it ships as `not_configured` or `manual`.

| Gateway | What `payments` returns |
| --- | --- |
| `manual` | `{ ok: true, mode: "manual", instructions }`. The instructions are the text entered in Admin. An admin marks the order paid by hand. |
| `square` | `{ ok: true, mode: "redirect", url }`. The browser goes to a Square payment page. |
| `stripe` | `{ ok: true, mode: "redirect", url }`. The browser goes to Stripe Checkout. |
| anything else | An error: `gateway_not_configured` (HTTP 503). |

Other responses: `invalid_request` (400), `not_found` (404), `not_open` (409, with the checkout's current status), `gateway_not_ready` (503, a key is missing), `gateway_error` (502), `server_error` (500).

What the Stripe adapter creates:

- **Founding 24:** one payment for the full upfront total in CAD. The card is saved for later use, but nothing in this code charges it again. Billing after the founding four weeks is still an open decision.
- **Regular plans:** a weekly subscription for the plan price, plus a second weekly line for the delivery fee when the plan pays one.
- The session carries the checkout token as `client_reference_id` and in `metadata[token]`, and returns to `/checkout.html?token=...&paid=1`.
- No tax lines are added. Confirm the tax treatment before going live.

To add another gateway, add one adapter to `_shared/gateways.ts`. It receives the checkout summary from the database and returns either `{mode: "manual", instructions}` or `{mode: "redirect", url}`. It also needs its own webhook that ends by calling `confirm_payment`.

### Stripe webhook

In Stripe, add an endpoint at:

```
https://<project-ref>.supabase.co/functions/v1/payment-webhook
```

Subscribe it to these events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `invoice.paid`
- `invoice.payment_failed`

| Event | Database call |
| --- | --- |
| `checkout.session.completed`, `checkout.session.async_payment_succeeded` (only when paid) | `confirm_payment` with the token, Stripe's amount, customer and subscription |
| `invoice.paid` with billing reason `subscription_cycle` | `record_renewal` |
| `invoice.payment_failed` | `record_failed_payment` |
| anything else | ignored, answered with 200 |

Replies: 400 for a missing or wrong signature (or a timestamp more than 5 minutes old), 500 if the database call fails so Stripe retries, 200 otherwise. The database decides whether the amount matches and whether a spot is still free. A refusal such as `overflow` or `amount_mismatch` is recorded there and still answered with 200, because retrying would not change it.

When the gateway is `stripe`, the database holds a spot for at least 40 minutes, whatever `hold_minutes` says. Stripe keeps a checkout page open for at least 30 minutes, so a shorter hold could lapse while the customer is still paying.

### Square

**Status: written from Square's published API and covered by offline tests with a stand-in for Square. It has not been run against a live Square account.** Do the test order in `docs/SETUP.md` before relying on it.

What the Square adapter creates: one payment link (`POST /v2/online-checkout/payment-links`, `quick_pay`) for exactly the checkout's total in CAD, with tipping off, the customer's email filled in, a return address of `checkout.html?token=...&paid=1`, and a payment note `FAMESA Ready order <checkout token>`. The same checkout asked for twice gets the same link (idempotency key). Square's order id is saved on the open checkout (`checkout_gateway_started`).

`payment-webhook` treats a request with an `x-square-hmacsha256-signature` header as Square's. The signature is HMAC-SHA256 over the webhook address followed by the raw body, base64, with the subscription's signature key. Subscribe to `payment.created` and `payment.updated`.

| Square event | What happens |
| --- | --- |
| `payment.created`, `payment.updated` with status `COMPLETED` | The checkout is found from the payment note, or from the saved Square order id. `confirm_payment` is called with Square's `amount_money` (a tip is never counted). |
| the same, for a payment that is not from the website (a sale at the till, an invoice) | Acknowledged and ignored. |
| any other status or event | Acknowledged and ignored. |

Replies: 400 for a missing or wrong signature, 500 if the database call fails so Square retries, 200 otherwise.

Square takes one payment per order. It does not renew a weekly plan by itself, so `record_renewal` is never called for Square; staff record later weeks in Admin. The hold on a spot is at least 40 minutes with Square, as with Stripe.

`POST {"action": "square_status"}` to `payments` with a signed-in staff session returns whether the keys are saved and what Square says about the location. It never returns a key. Admin, Settings, Square account uses it.

## Scheduled emails

`send-emails` must be called every 5 minutes. The database does this itself. Database file `0011_scheduler_secret.sql` makes a random secret once and keeps it in a locked table (`server_secrets`); the schedule sends it and the function checks it with the database. Nobody types or pastes it.

Enable the `pg_cron` and `pg_net` extensions (Database, Extensions), then run this once in the SQL editor with your project ref:

```sql
select cron.schedule(
  'famesa-send-emails',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := 'https://<project-ref>.supabase.co/functions/v1/send-emails',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', (select value from public.server_secrets where name = 'cron')
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
```

To see the last runs: `select status_code, content::text, created from net._http_response order by created desc limit 5;`

To stop it: `select cron.unschedule('famesa-send-emails');`

Each run calls `run_scheduled_tasks`, claims up to 25 queued emails with `outbox_claim`, sends them, and reports each result with `outbox_done`. The reply is a summary: `{ ok, tasks, claimed, sent, failed, provider_configured, errors }`.

Emails come only from the outbox, which the database fills for customers who have ordered or joined the waitlist. Nothing here reads or mails the lead list.

Templates: `payment_confirmation`, `guides`, `window_open`, `window_closing`, `delivery_reminder`, `out_for_delivery`, `delivered`, `week1_checkin`, `credit_unlocked`, `waitlist_spot_open`. Offer terms and the guarantee are read from settings at send time, so an edit in Admin changes the next email.

## Waitlist (double opt-in)

1. The waitlist page posts `{ name, email, phone, plan_interest, reason }` to `waitlist`.
2. The function calls `waitlist_signup`, which stores the sign-up with status `unverified` and returns a one-time link token. Only the token's SHA-256 hash is kept in the table.
3. The function emails `https://<site>/waitlist.html?confirm=<token>` through Resend, from `FAMESA Ready <anthony@famesa.catering>`. The site address comes from Admin, Settings (`brand.site_url`), then `SITE_URL`. The page's own Origin header is never used to build the link.
4. Opening the link makes the page call the `waitlist_verify` database function, which marks the sign-up verified and gives it a position. The link works for 7 days.

Only verified sign-ups are counted on the dashboard, given a position, exported, or sent a spot-open notice. The others show under "Not confirmed yet" in Admin, Waitlist.

The reply to the browser is the same (`{ ok: true, state: "check_email" }`) for a new sign-up, a repeat and an address that is already confirmed, so the form cannot be used to find out who is on the list. The email repeats nothing the visitor typed.

Because this endpoint makes the site send email to an address a stranger typed, `waitlist_signup` limits it: 6 sign-ups an hour from one network address, one email a minute and 3 a day to one email address, and 80 verification emails a day in total. A hidden form field catches simple scripts. If sign-ups are ever abused beyond that, add a CAPTCHA in front of the form.

If `RESEND_API_KEY`, the sender address or the site address is missing, the function answers `503 email_not_ready` and stores nothing.

## Tests

From `supabase/functions`:

```bash
npx -y deno test _tests/
```

The tests need no network and no database. They cover money and date formatting, placeholder filling, every email template rendered from payloads the real SQL produced (`_tests/fixtures.json`), the waitlist sign-up and its verification email, Stripe signature checks, the Stripe session contents, webhook routing and the mailer.

To type-check the entry files (this downloads `@supabase/supabase-js` once):

```bash
npx -y deno check payments/index.ts payment-webhook/index.ts send-emails/index.ts waitlist/index.ts
```

## Before opening checkout: live test run

1. Set the test-mode Stripe keys and deploy the functions.
2. Set the gateway to `stripe` in Admin and `hold_minutes` to 30.
3. Place a Founding 24 order and pay with Stripe's test card `4242 4242 4242 4242`. Check that the order shows as paid in Admin and the confirmation email arrives.
4. Place a regular plan order the same way and check it shows as paid.
5. Weekly renewals and failed renewals only happen a week after a test order. Leave one test subscription running and check that the renewal appears in Admin a week later, before real customers reach their second week.
6. Call `send-emails` once without the secret and confirm it answers 401.
