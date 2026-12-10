// waitlist: takes a waitlist sign-up and emails the verification link (double opt-in).
// POST { name, email, phone?, plan_interest?, reason? }  ->  { ok: true, state: "check_email" }
// Callable by visitors. The sign-up is stored as unverified; it joins the list only when the
// emailed link is clicked (the site then calls the waitlist_verify database function).
// RESEND_API_KEY is read from the function secrets. It is never in the repository or the site.
import { corsHeaders, json, rpc } from "../_shared/db.ts";
import { clientIp, joinWaitlist } from "../_shared/waitlist.ts";

Deno.serve(async (req) => {
  const cors = corsHeaders();
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, cors);

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 4000) return json({ ok: false, error: "invalid_request" }, 400, cors);
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "invalid_request" }, 400, cors);
  }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid_request" }, 400, cors);

  try {
    const out = await joinWaitlist(body, clientIp(req.headers), { rpc, env: (n) => Deno.env.get(n) });
    return json(out.body, out.status, cors);
  } catch (e) {
    console.error("waitlist:", e);
    return json({ ok: false, error: "server_error" }, 500, cors);
  }
});
