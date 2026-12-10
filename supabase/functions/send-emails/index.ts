// send-emails: run on a schedule (every 5 minutes).
// 1. run_scheduled_tasks() queues the timed emails (order window, reminders, check-in, credit).
// 2. outbox_claim() takes a batch, each email is rendered and sent, outbox_done() records the result.
// Deploy with --no-verify-jwt; the x-cron-secret header is the check.
import { json, rpc } from "../_shared/db.ts";
import { render } from "../_shared/emails.ts";
import { mailerConfigured, type MailerEnv, NOT_CONFIGURED, sendEmail, senderFrom } from "../_shared/mailer.ts";
import { timingSafeEqual } from "../_shared/stripe-signature.ts";

const BATCH = 25;

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !timingSafeEqual(given, secret)) return json({ error: "unauthorized" }, 401);

  try {
    const tasks = await rpc("run_scheduled_tasks");
    // With no email provider set up, leave the queue untouched: emails wait instead of being marked failed.
    // The sender is EMAIL_FROM, or the brand name and support email from settings when it is not set.
    const from = senderFrom(Deno.env.get("EMAIL_FROM"), await rpc("get_site"));
    if (!mailerConfigured({ resendApiKey: Deno.env.get("RESEND_API_KEY"), from, replyTo: null })) {
      console.error("send-emails:", NOT_CONFIGURED);
      return json({ ok: true, tasks, claimed: 0, sent: 0, failed: 0, provider_configured: false, errors: [] });
    }
    const batch = await rpc("outbox_claim", { p_limit: BATCH });
    const emails: { id: string; to_email: string; template: string; payload: Record<string, unknown> }[] = batch?.emails ?? [];
    const site = batch?.site ?? {};
    const ctx = {
      site,
      guides: batch?.guides ?? [],
      first_delivery_date: batch?.first_delivery_date ?? null,
      site_url: String(site?.brand?.site_url || Deno.env.get("SITE_URL") || ""),
    };
    const env: MailerEnv = {
      resendApiKey: Deno.env.get("RESEND_API_KEY"),
      from,
      replyTo: Deno.env.get("EMAIL_REPLY_TO") || site?.brand?.support_email || null,
    };
    const configured = mailerConfigured(env);
    if (!configured && emails.length) console.error("send-emails:", NOT_CONFIGURED);

    let sent = 0, failed = 0;
    const errors: { id: string; template: string; error: string }[] = [];
    for (const e of emails) {
      let result;
      try {
        result = configured
          ? await sendEmail(e.id, e.to_email, render(e.template, e.payload, ctx), env)
          : { ok: false, ref: null, error: NOT_CONFIGURED };
      } catch (err) {
        result = { ok: false, ref: null, error: err instanceof Error ? err.message : String(err) };
      }
      await rpc("outbox_done", { p_id: e.id, p_ok: result.ok, p_ref: result.ref, p_error: result.error });
      if (result.ok) sent += 1;
      else { failed += 1; errors.push({ id: e.id, template: e.template, error: result.error ?? "unknown" }); }
    }
    return json({ ok: true, tasks, claimed: emails.length, sent, failed, provider_configured: configured, errors });
  } catch (e) {
    console.error("send-emails:", e);
    return json({ ok: false, error: e instanceof Error ? e.message : "server_error" }, 500);
  }
});
