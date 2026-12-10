// Waitlist double opt-in: the part of the `waitlist` function that can be tested offline.
// 1. waitlist_signup() stores the sign-up as unverified and returns a fresh link token.
// 2. The verification email goes out through Resend.
// 3. The visitor clicks the link; the site calls waitlist_verify() and they join the list.
import { type EmailContext, waitlistVerifyEmail, waitlistVerifyUrl } from "./emails.ts";
import { mailerConfigured, type MailerEnv, type SendResult, sendEmail, senderFrom } from "./mailer.ts";
import type { Json } from "./format.ts";

export interface WaitlistDeps {
  /** Calls a database function with the server key. */
  // deno-lint-ignore no-explicit-any
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<any>;
  env: (name: string) => string | undefined;
  fetch?: typeof fetch;
  /** Idempotency key for one send. Replaced in tests. */
  newId?: () => string;
}
export interface WaitlistResult { status: number; body: Json }

const str = (v: unknown, max: number) => (typeof v === "string" ? v : "").trim().slice(0, max);

/** The visitor's network address, used only to limit how often one visitor can ask for emails. */
export function clientIp(headers: Headers): string {
  const first = (headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  return (first || (headers.get("x-real-ip") ?? "").trim() || "unknown").slice(0, 64);
}

/**
 * Handles one sign-up. The reply never says whether the address was already on the list:
 * a new sign-up, a repeat and an already confirmed address all get { ok: true, state: "check_email" }.
 */
// deno-lint-ignore no-explicit-any
export async function joinWaitlist(input: any, ip: string, deps: WaitlistDeps): Promise<WaitlistResult> {
  // A field people cannot see. Only a script fills it in, so pretend it worked and send nothing.
  if (str(input?.hp, 200)) return { status: 200, body: { ok: true, state: "check_email" } };

  const details = {
    name: str(input?.name, 200), email: str(input?.email, 320).toLowerCase(), phone: str(input?.phone, 60),
    plan_interest: str(input?.plan_interest, 80), reason: str(input?.reason, 80),
  };
  if (details.name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(details.email)) {
    return { status: 200, body: { ok: false, error: "invalid_details" } };
  }

  // Check the email set-up before storing anything: a sign-up nobody can confirm helps nobody.
  const site = await deps.rpc("get_site");
  const ctx: EmailContext = { site, site_url: String(site?.brand?.site_url || deps.env("SITE_URL") || "") };
  const env: MailerEnv = {
    resendApiKey: deps.env("RESEND_API_KEY"),
    from: senderFrom(deps.env("EMAIL_FROM"), site),
    replyTo: deps.env("EMAIL_REPLY_TO") || site?.brand?.support_email || null,
    fetch: deps.fetch,
  };
  if (!mailerConfigured(env) || !waitlistVerifyUrl("x", ctx)) {
    console.error("waitlist: email is not set up (RESEND_API_KEY, sender address or site address missing)");
    return { status: 503, body: { ok: false, error: "email_not_ready" } };
  }

  const r = await deps.rpc("waitlist_signup", { p: details, p_ip: ip });
  if (!r?.ok) return { status: 200, body: { ok: false, error: String(r?.error ?? "server_error") } };
  if (!r.send) return { status: 200, body: { ok: true, state: "check_email" } };

  let sent: SendResult;
  try {
    const email = waitlistVerifyEmail(String(r.token), Number(r.link_days) || 7, ctx);
    sent = await sendEmail(`waitlist-${(deps.newId ?? (() => crypto.randomUUID()))()}`, String(r.email), email, env);
  } catch (e) {
    sent = { ok: false, ref: null, error: e instanceof Error ? e.message : String(e) };
  }
  if (!sent.ok) {
    console.error("waitlist: verification email not sent:", sent.error);
    await deps.rpc("waitlist_send_failed", { p_email: details.email }).catch(() => {});
    return { status: 502, body: { ok: false, error: "send_failed" } };
  }
  return { status: 200, body: { ok: true, state: "check_email" } };
}
