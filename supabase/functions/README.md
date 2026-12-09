# FAMESA Ready: Edge Functions

Three Supabase Edge Functions sit between the static site, the database and the outside services.

| Function | Called by | What it does |
| --- | --- | --- |
| `payments` | The checkout page (browser) | Takes a checkout token, loads the order from the database, and starts payment with the gateway chosen in Admin. Amounts come only from the database. |
| `payment-webhook` | Stripe | Verifies Stripe's signature, then records the payment, weekly renewal or failed charge in the database. |
| `send-emails` | A 5-minute schedule | Runs the scheduled tasks (order window opens and closes, reminders), then sends queued emails through Resend. |

All database work goes through the SQL functions in `supabase/migrations`. These functions never write to tables directly, apart from reading the `payment` row in `settings`.

**Status: the Stripe adapter and the Resend sender have not been run against a live Stripe or Resend account.** They are covered by offline tests with a stand-in for the network, and they follow the published APIs, but nobody has yet taken a real test-mode payment or sent a real email with this code. Do a full test-mode run (steps at the bottom) before opening checkout.

## Files

```
_shared/db.ts                service-role database client, CORS and JSON helpers
_shared/format.ts            money, dates, Winnipeg time, {placeholder} filling
_shared/emails.ts            the ten email templates (HTML and plain text)
_shared/gateways.ts          payment adapters: manual, stripe
_shared/stripe-signature.ts  Stripe webhook signature check (Web Crypto)
_shared/stripe-events.ts     what each Stripe event does in the database
_shared/mailer.ts            Resend sender
payments/index.ts            POST {token} -> manual instructions or a redirect URL
payment-webhook/index.ts     Stripe webhook endpoint
send-emails/index.ts         scheduled task runner and email sender
_tests/                      offline tests and fixtures taken from the real SQL
```

## Secrets (environment variables)

`SUPABASE_URL` and the server key (`SUPABASE_SECRET_KEYS` on current projects, `SUPABASE_SERVICE_ROLE_KEY` on older ones) are provided by Supabase to every function. You do not set them.

| Variable | Used by | Required | Notes |
| --- | --- | --- | --- |
| `SITE_ORIGIN` | `payments` | Recommended | The site address allowed to call `payments` from a browser, for example `https://ready.example.com`. Defaults to `*`. |
| `SITE_URL` | `payments`, `send-emails` | Recommended | Used to build the return link after payment and the links in emails, when `brand.site_url` is empty in settings. No trailing slash needed. If neither is set, `payments` falls back to the page's own address and emails go out without link buttons. |
| `STRIPE_SECRET_KEY` | `payments` | Only when the gateway is `stripe` | Use a test key (`sk_test_...`) until the test run passes. |
| `STRIPE_WEBHOOK_SECRET` | `payment-webhook` | Only when the gateway is `stripe` | The signing secret (`whsec_...`) of the webhook endpoint. Without it every webhook is refused. |
| `CRON_SECRET` | `send-emails` | Yes | Any long random string. The schedule must send the same value in the `x-cron-secret` header. Without it every call is refused. |
| `RESEND_API_KEY` | `send-emails` | To send email | Without it nothing is sent and queued emails wait in the queue until it is set. |
| `EMAIL_FROM` | `send-emails` | To send email | `FAMESA Ready <anthony@famesa.catering>`. The domain `famesa.catering` must be verified in Resend (docs/SETUP.md, step 2a). |
| `EMAIL_REPLY_TO` | `send-emails` | Optional | Defaults to the support email in settings. |

Set them with the Supabase CLI:

```bash
supabase secrets set SITE_ORIGIN=https://ready.example.com SITE_URL=https://ready.example.com
```

```bash
supabase secrets set CRON_SECRET=replace-with-a-long-random-string
```

```bash
supabase secrets set RESEND_API_KEY=re_xxx EMAIL_FROM="FAMESA Ready <anthony@famesa.catering>"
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

All three are deployed with `--no-verify-jwt` (also set in `supabase/config.toml`). Supabase's built-in check only understands the older JWT-style keys, and the site uses the newer publishable key. Each function has its own check instead:

- `payments` acts only on a checkout token, a long random value that only the customer's browser holds. Amounts always come from the database.
- `payment-webhook` checks Stripe's signature.
- `send-emails` checks `CRON_SECRET`.

## Payment gateway

The gateway is the `gateway` value in the `payment` settings row, set in Admin. It is an open decision, so it ships as `not_configured` or `manual`.

| Gateway | What `payments` returns |
| --- | --- |
| `manual` | `{ ok: true, mode: "manual", instructions }`. The instructions are the text entered in Admin. An admin marks the order paid by hand. |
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

## Scheduled emails

`send-emails` must be called every 5 minutes. Enable the `pg_cron` and `pg_net` extensions (Database, Extensions), then run this once in the SQL editor with your project ref and the same secret you stored as `CRON_SECRET`:

```sql
select cron.schedule(
  'famesa-send-emails',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := 'https://<project-ref>.supabase.co/functions/v1/send-emails',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', '<your CRON_SECRET>'
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
```

To stop it: `select cron.unschedule('famesa-send-emails');`

Each run calls `run_scheduled_tasks`, claims up to 25 queued emails with `outbox_claim`, sends them, and reports each result with `outbox_done`. The reply is a summary: `{ ok, tasks, claimed, sent, failed, provider_configured, errors }`.

Emails come only from the outbox, which the database fills for customers who have ordered or joined the waitlist. Nothing here reads or mails the lead list.

Templates: `payment_confirmation`, `guides`, `window_open`, `window_closing`, `delivery_reminder`, `out_for_delivery`, `delivered`, `week1_checkin`, `credit_unlocked`, `waitlist_spot_open`. Offer terms and the guarantee are read from settings at send time, so an edit in Admin changes the next email.

## Tests

From `supabase/functions`:

```bash
npx -y deno test _tests/
```

The tests need no network and no database. They cover money and date formatting, placeholder filling, every email template rendered from payloads the real SQL produced (`_tests/fixtures.json`), Stripe signature checks, the Stripe session contents, webhook routing and the mailer.

To type-check the entry files (this downloads `@supabase/supabase-js` once):

```bash
npx -y deno check payments/index.ts payment-webhook/index.ts send-emails/index.ts
```

## Before opening checkout: live test run

1. Set the test-mode Stripe keys and deploy the three functions.
2. Set the gateway to `stripe` in Admin and `hold_minutes` to 30.
3. Place a Founding 24 order and pay with Stripe's test card `4242 4242 4242 4242`. Check that the order shows as paid in Admin and the confirmation email arrives.
4. Place a regular plan order the same way and check it shows as paid.
5. Weekly renewals and failed renewals only happen a week after a test order. Leave one test subscription running and check that the renewal appears in Admin a week later, before real customers reach their second week.
6. Call `send-emails` once without the secret and confirm it answers 401.
