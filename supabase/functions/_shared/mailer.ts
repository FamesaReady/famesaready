// Email provider adapter. One provider (Resend) is implemented; another can be added here
// without touching the templates or the queue.
import type { RenderedEmail } from "./emails.ts";

export interface MailerEnv {
  resendApiKey?: string | null;
  from?: string | null;
  replyTo?: string | null;
  fetch?: typeof fetch;
}
export interface SendResult { ok: boolean; ref: string | null; error: string | null }

export const NOT_CONFIGURED = "email provider not configured";

/**
 * The sender address: EMAIL_FROM when it is set, otherwise the brand name and support email from
 * settings ("FAMESA Ready <anthony@famesa.catering>"). The domain must be verified in Resend.
 */
// deno-lint-ignore no-explicit-any
export function senderFrom(emailFrom: string | null | undefined, site: any): string | null {
  const explicit = String(emailFrom ?? "").trim();
  if (explicit) return explicit;
  const address = String(site?.brand?.support_email ?? "").trim();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(address)) return null;
  const name = String(site?.brand?.name ?? "").replace(/[<>"\r\n]/g, "").trim();
  return name ? `${name} <${address}>` : address;
}

export function mailerConfigured(env: MailerEnv): boolean {
  return Boolean(env.resendApiKey && env.from);
}

/** Sends one email. `id` is the outbox row id, used so a retry cannot send the email twice. */
export async function sendEmail(id: string, to: string, email: RenderedEmail, env: MailerEnv): Promise<SendResult> {
  if (!mailerConfigured(env)) return { ok: false, ref: null, error: NOT_CONFIGURED };
  try {
    const res = await (env.fetch ?? fetch)("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.resendApiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `famesa-outbox-${id}`,
      },
      body: JSON.stringify({
        from: env.from, to: [to], subject: email.subject, html: email.html, text: email.text,
        ...(env.replyTo ? { reply_to: env.replyTo } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, ref: null, error: `Resend ${res.status}: ${data?.message ?? data?.name ?? "request failed"}` };
    return { ok: true, ref: data?.id ?? null, error: null };
  } catch (e) {
    return { ok: false, ref: null, error: `Resend request failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}
