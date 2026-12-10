// Email templates. Every price, date, offer term and the guarantee wording comes from
// get_site() (the admin's single source), so one edit there updates every email.
// Dependency-free apart from format.ts so it can be tested offline.
import {
  dayAndDate, fill, type Json, localDate, localDateTime, longDate, money, weekRhythm,
} from "./format.ts";

export const TEMPLATES = [
  "payment_confirmation", "guides", "window_open", "window_closing", "delivery_reminder",
  "out_for_delivery", "delivered", "week1_checkin", "credit_unlocked", "waitlist_spot_open",
] as const;
export type Template = typeof TEMPLATES[number];

/** What outbox_claim() returns alongside the batch. site_url may be supplied by the sender. */
export interface EmailContext {
  site: Json;
  guides?: Json[];
  first_delivery_date?: string | null;
  site_url?: string | null;
}
export interface RenderedEmail { subject: string; html: string; text: string }

// ---------------------------------------------------------------- building blocks
type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; text: string }
  | { kind: "rows"; rows: [string, string][] }
  | { kind: "list"; items: string[] }
  | { kind: "button"; label: string; url: string }
  | { kind: "note"; title: string; text: string };

const RED = "#650604";
const INK = "#1f2320";
const MUTED = "#6b6a63";
const LINE = "#ddd7cb";
const LINEN = "#f4f1eb";
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const nl2br = (value: string) => esc(value).replace(/\r?\n/g, "<br>");

function firstName(name: unknown): string {
  const n = String(name ?? "").trim().split(/\s+/)[0];
  return n || "there";
}

function siteUrl(ctx: EmailContext): string {
  return String(ctx.site_url || ctx.site?.brand?.site_url || "").trim().replace(/\/+$/, "");
}

/** A link button when the site address is known; otherwise a plain sentence. */
function linkTo(ctx: EmailContext, path: string, label: string, fallback: string): Block {
  const base = siteUrl(ctx);
  return base ? { kind: "button", label, url: `${base}${path}` } : { kind: "p", text: fallback };
}

function blockHtml(b: Block): string {
  switch (b.kind) {
    case "p":
      return `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${INK};">${nl2br(b.text)}</p>`;
    case "h":
      return `<h2 style="margin:28px 0 10px;font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:${RED};font-weight:600;">${esc(b.text)}</h2>`;
    case "rows":
      return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 16px;">${
        b.rows.map(([k, v]) =>
          `<tr><td style="padding:10px 12px 10px 0;border-bottom:1px solid ${LINE};font-size:14px;color:${MUTED};vertical-align:top;width:38%;">${esc(k)}</td>` +
          `<td style="padding:10px 0;border-bottom:1px solid ${LINE};font-size:15px;line-height:1.5;color:${INK};vertical-align:top;">${nl2br(v)}</td></tr>`
        ).join("")
      }</table>`;
    case "list":
      return `<ul style="margin:0 0 16px;padding:0 0 0 20px;font-size:16px;line-height:1.6;color:${INK};">${
        b.items.map((i) => `<li style="margin:0 0 6px;">${nl2br(i)}</li>`).join("")
      }</ul>`;
    case "button":
      return `<p style="margin:24px 0;"><a href="${esc(b.url)}" style="display:inline-block;background:${RED};color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:13px 24px;border-radius:4px;">${esc(b.label)}</a></p>`;
    case "note":
      return `<div style="margin:24px 0;padding:16px 18px;background:${LINEN};border-left:3px solid ${RED};">` +
        `<p style="margin:0 0 6px;font-size:15px;font-weight:600;color:${INK};">${esc(b.title)}</p>` +
        `<p style="margin:0;font-size:15px;line-height:1.6;color:${INK};">${nl2br(b.text)}</p></div>`;
  }
}

function blockText(b: Block): string {
  switch (b.kind) {
    case "p": return b.text;
    case "h": return b.text.toUpperCase();
    case "rows": return b.rows.map(([k, v]) => `${k}: ${v.replace(/\r?\n/g, ", ")}`).join("\n");
    case "list": return b.items.map((i) => `- ${i}`).join("\n");
    case "button": return `${b.label}: ${b.url}`;
    case "note": return `${b.title}\n${b.text}`;
  }
}

function layout(subject: string, blocks: Block[], ctx: EmailContext): RenderedEmail {
  const brand: Json = ctx.site?.brand ?? {};
  const name = String(brand.name || "FAMESA Ready");
  const support = String(brand.support_email || "").trim();
  const insta = String(brand.instagram || "").trim().replace(/^@/, "");
  const footerLines = [
    `${name}, Winnipeg, Manitoba`,
    support ? `Questions? Email ${support}` : "",
    insta ? `Instagram @${insta}` : "",
  ].filter(Boolean);

  const footerHtml = [
    `${esc(name)}, Winnipeg, Manitoba`,
    support ? `Questions? Email <a href="mailto:${esc(support)}" style="color:${MUTED};">${esc(support)}</a>` : "",
    insta ? `Instagram <a href="https://www.instagram.com/${esc(insta)}/" style="color:${MUTED};">@${esc(insta)}</a>` : "",
  ].filter(Boolean).join("<br>");

  const html = `<!doctype html>
<html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${LINEN};font-family:${FONT};">
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:${LINEN};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid ${LINE};">
<tr><td style="padding:22px 28px;border-bottom:2px solid ${RED};font-size:15px;letter-spacing:.22em;text-transform:uppercase;font-weight:600;color:${RED};">${esc(name)}</td></tr>
<tr><td style="padding:28px 28px 12px;">
${blocks.map(blockHtml).join("\n")}
</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid ${LINE};font-size:13px;line-height:1.7;color:${MUTED};">${footerHtml}</td></tr>
</table></td></tr></table>
</body></html>`;

  const text = [...blocks.map(blockText), "--", ...footerLines].join("\n\n")
    .replace(/\n{3,}/g, "\n\n").trim() + "\n";
  return { subject, html, text };
}

// ---------------------------------------------------------------- shared content
function addressLines(a: Json | null | undefined): string {
  if (!a) return "";
  const street = [a.unit ? `${a.unit}-${a.line1 ?? ""}` : a.line1].filter(Boolean).join("");
  const cityLine = [[a.city, a.province].filter(Boolean).join(", "), a.postal_code].filter(Boolean).join("  ");
  return [street, cityLine].filter(Boolean).join("\n");
}

function guarantee(ctx: EmailContext): Block[] {
  const g: Json = ctx.site?.guarantee ?? {};
  if (!g.text) return [];
  return [{ kind: "note", title: fill(g.title || "Our guarantee", ctx.site), text: fill(g.text, ctx.site) }];
}

function eatFirst(ctx: EmailContext): Block[] {
  const items: Json[] = Array.isArray(ctx.site?.eat_first) ? ctx.site.eat_first : [];
  if (!items.length) return [];
  return [
    { kind: "h", text: "Eat-first order" },
    { kind: "list", items: items.map((e) => `${e.label}: ${e.text}`) },
  ];
}

function closesAt(payload: Json, ctx: EmailContext): string {
  return localDateTime(payload.closes_at, ctx.site?.schedule?.timezone || "America/Winnipeg");
}

/** Guide bodies are plain text with "## " headings and "- " lists. */
function guideBody(body: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) { blocks.push({ kind: "p", text: para.join("\n") }); para = []; }
    if (list.length) { blocks.push({ kind: "list", items: list }); list = []; }
  };
  for (const raw of String(body).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    if (/^#{1,3}\s+/.test(line)) { flush(); blocks.push({ kind: "p", text: line.replace(/^#{1,3}\s+/, "") + ":" }); continue; }
    if (/^[-*]\s+/.test(line)) { if (para.length) flush(); list.push(line.replace(/^[-*]\s+/, "")); continue; }
    if (list.length) flush();
    para.push(line);
  }
  flush();
  return blocks;
}

// ---------------------------------------------------------------- templates
function paymentConfirmation(payload: Json, ctx: EmailContext): RenderedEmail {
  const c: Json = payload.checkout ?? {};
  const plan: Json = c.plan ?? {};
  const site = ctx.site;
  const f: Json = site?.founding ?? {};
  const rhythm = weekRhythm(site?.schedule);
  const founding = Boolean(c.is_founding);
  const offer = String(f.name || "Founding 24");
  const weeks = Number(c.weeks ?? 1);

  const delivery = founding && Number(c.delivery_fee_cents) === 0
    ? "Free for your first month"
    : Number(c.delivery_fee_cents) > 0 ? money(c.delivery_fee_cents) : "Free delivery";
  const picks: Json[] = Array.isArray(c.picks) ? c.picks : [];

  const rows: [string, string][] = [
    ["Plan", `${plan.name ?? ""}: ${plan.meals_per_week ?? ""} meals a week`],
  ];
  if (founding) rows.push([offer, c.founding_number ? `Member #${c.founding_number}` : "Confirmed"]);
  rows.push(["Covers", weeks > 1 ? `${weeks} weeks, paid upfront` : "Your first week"]);
  rows.push(["Delivery", delivery]);
  rows.push(["Total paid", `${money(c.total_cents)} CAD`]);
  rows.push(["First delivery", longDate(c.first_delivery_date)]);
  rows.push(["Then", `Every ${rhythm.delivery}`]);
  rows.push(["Delivery address", [c.name, addressLines(c.address)].filter(Boolean).join("\n")]);

  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(c.name)},` },
    { kind: "p", text: founding
        ? `Payment received. Your ${offer} spot is confirmed.`
        : "Payment received. Your order is confirmed." },
    { kind: "h", text: "Order summary" },
    { kind: "rows", rows },
  ];

  blocks.push({ kind: "h", text: "Your meals" });
  if (picks.length) {
    blocks.push({ kind: "list", items: picks.map((p) => `${p.quantity} x ${p.name}`) });
    blocks.push({ kind: "p", text: `You can change your picks in your account while the order window is open, ${rhythm.open} to ${rhythm.close}.` });
  } else {
    blocks.push({ kind: "p", text:
      `You pick your meals in your account when the order window opens. The window runs ${rhythm.open} to ${rhythm.close} for the following ${rhythm.delivery}. We will email you when it opens.` });
  }

  blocks.push({ kind: "h", text: "What happens next" });
  blocks.push({ kind: "list", items: [
    "Your guides arrive by email within 24 hours.",
    `Each week, the order window runs ${rhythm.open} to ${rhythm.close} for the following ${rhythm.delivery}.`,
    `Your first delivery arrives ${longDate(c.first_delivery_date)}.`,
  ] });

  if (founding && Array.isArray(f.terms) && f.terms.length) {
    blocks.push({ kind: "h", text: `Your ${offer} terms` });
    blocks.push({ kind: "rows", rows: f.terms.map((t: Json) => [String(t.label ?? ""), fill(t.text, site)] as [string, string]) });
  }

  blocks.push(...guarantee(ctx));
  blocks.push(linkTo(ctx, "/account.html", "Open your account",
    "Sign in to your account on our website with this email address to see your order."));

  const subject = founding
    ? `You're in. ${offer} is confirmed.`
    : `Order confirmed. First delivery ${dayAndDate(c.first_delivery_date)}.`;
  return layout(subject, blocks, ctx);
}

function guidesEmail(payload: Json, ctx: EmailContext): RenderedEmail {
  const guides: Json[] = Array.isArray(ctx.guides) ? ctx.guides : [];
  const base = siteUrl(ctx);
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: guides.length
        ? "Your guides are here. Keep this email handy for your first delivery."
        : "Your guides are on the way." },
  ];
  for (const g of guides) {
    blocks.push({ kind: "h", text: String(g.title ?? "") });
    if (g.summary) blocks.push({ kind: "p", text: String(g.summary) });
    if (String(g.body ?? "").trim()) blocks.push(...guideBody(String(g.body)));
    if (base) blocks.push({ kind: "button", label: `Read the ${g.title}`, url: `${base}/guides.html#${encodeURIComponent(String(g.slug ?? ""))}` });
  }
  blocks.push(...eatFirst(ctx));
  blocks.push({ kind: "p", text: base
    ? "All of your guides are also in your account."
    : "All of your guides are also in your account on our website." });
  return layout(`Your ${ctx.site?.brand?.name || "FAMESA Ready"} guides`, blocks, ctx);
}

function windowOpen(payload: Json, ctx: EmailContext): RenderedEmail {
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: `Your order window is open. Pick your meals for ${dayAndDate(payload.delivery_date)}.` },
    { kind: "p", text: `The window closes ${closesAt(payload, ctx)}, Winnipeg time.` },
    linkTo(ctx, "/account.html", "Pick your meals", "Sign in to your account on our website to pick your meals."),
  ];
  return layout(`Your order window is open for ${dayAndDate(payload.delivery_date)}`, blocks, ctx);
}

function windowClosing(payload: Json, ctx: EmailContext): RenderedEmail {
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: `You have not picked your meals for ${dayAndDate(payload.delivery_date)} yet.` },
    { kind: "p", text: `The order window closes ${closesAt(payload, ctx)}, Winnipeg time. After that, picks lock and the cook list is final.` },
    linkTo(ctx, "/account.html", "Pick your meals now", "Sign in to your account on our website to pick your meals."),
  ];
  return layout(`Closing soon: pick your meals for ${dayAndDate(payload.delivery_date)}`, blocks, ctx);
}

function deliveryReminder(payload: Json, ctx: EmailContext): RenderedEmail {
  const a: Json = payload.address ?? {};
  const rows: [string, string][] = [
    ["Delivery day", longDate(payload.delivery_date)],
    ["Address", addressLines(a)],
  ];
  if (a.delivery_notes) rows.push(["Delivery notes", String(a.delivery_notes)]);
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: `Your meals arrive ${dayAndDate(payload.delivery_date)}.` },
    { kind: "rows", rows },
    { kind: "p", text: "We will email you when your box is out for delivery, and again when it is delivered." },
  ];
  return layout(`Your delivery arrives ${dayAndDate(payload.delivery_date)}`, blocks, ctx);
}

function outForDelivery(payload: Json, ctx: EmailContext): RenderedEmail {
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: "Your box is out for delivery today." },
    { kind: "p", text: "We will email you again once it has been delivered." },
  ];
  return layout("Your meals are out for delivery", blocks, ctx);
}

function delivered(payload: Json, ctx: EmailContext): RenderedEmail {
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: "Your meals have been delivered. Enjoy." },
    ...eatFirst(ctx),
    { kind: "p", text: "Storage and reheating steps are in your guides." },
    linkTo(ctx, "/guides.html", "Open the guides", "Your guides are in your account on our website."),
  ];
  return layout("Your meals have been delivered", blocks, ctx);
}

function week1Checkin(payload: Json, ctx: EmailContext): RenderedEmail {
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: "Your first week is underway. How was it?" },
    { kind: "p", text: "Rate each dish from 1 to 5 in your account. One tap per dish. Your ratings decide which dishes stay on the menu." },
    linkTo(ctx, "/account.html", "Rate your dishes", "Sign in to your account on our website to rate your dishes."),
    ...guarantee(ctx),
  ];
  return layout("How was your first week?", blocks, ctx);
}

function creditUnlocked(payload: Json, ctx: EmailContext): RenderedEmail {
  const site = ctx.site;
  const f: Json = site?.founding ?? {};
  const brand: Json = site?.brand ?? {};
  const amount = money(payload.amount_cents ?? f.credit_cents);
  const tz = site?.schedule?.timezone || "America/Winnipeg";
  const guests = f.credit_min_guests;
  const bookUrl = String(brand.family_table_url || "").trim();
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: `Your ${amount} private dining credit is unlocked.` },
    { kind: "rows", rows: [
      ["Credit", `${amount} toward a FAMESA Family Table private dinner`],
      ["Guests", guests ? `${guests} or more` : "See your offer terms"],
      ["Use it by", localDate(payload.expires_at, tz)],
      ["Limit", "One per household"],
    ] },
    bookUrl
      ? { kind: "button", label: "Book a private dinner", url: bookUrl }
      : { kind: "p", text: brand.support_email
          ? `To book your private dinner, email ${brand.support_email}.`
          : "To book your private dinner, reply to this email." },
    { kind: "p", text: "Your credit and its expiry date are always shown in your account." },
  ];
  return layout(`Your ${amount} private dining credit is unlocked`, blocks, ctx);
}

function waitlistSpotOpen(payload: Json, ctx: EmailContext): RenderedEmail {
  const name = String(ctx.site?.brand?.name || "FAMESA Ready");
  const blocks: Block[] = [
    { kind: "p", text: `Hi ${firstName(payload.name)},` },
    { kind: "p", text: `A spot has opened at ${name}.` },
    { kind: "p", text: "If you still want in, you can order now. Plans and prices are on our site." },
    linkTo(ctx, "/", "See plans and order", "Visit our website to see plans and order."),
  ];
  return layout(`A spot has opened at ${name}`, blocks, ctx);
}

/** Where the link in the waitlist verification email points. Empty when the site address is not known. */
export function waitlistVerifyUrl(token: string, ctx: EmailContext): string {
  const base = siteUrl(ctx);
  return base ? `${base}/waitlist.html?confirm=${encodeURIComponent(token)}` : "";
}

/**
 * Waitlist double opt-in. Sent straight away by the `waitlist` function, not through the queue.
 * It goes to an address that has not been confirmed yet, so it carries nothing the visitor typed.
 */
export function waitlistVerifyEmail(token: string, linkDays: number, ctx: EmailContext): RenderedEmail {
  const name = String(ctx.site?.brand?.name || "FAMESA Ready");
  const url = waitlistVerifyUrl(token, ctx);
  if (!url) throw new Error("waitlist verification needs the site address (brand.site_url or SITE_URL)");
  const days = Math.max(1, Math.round(Number(linkDays) || 7));
  const blocks: Block[] = [
    { kind: "p", text: `Please confirm your email address to join the ${name} waitlist.` },
    { kind: "button", label: "Confirm my email", url },
    { kind: "p", text: `The link works for ${days} ${days === 1 ? "day" : "days"}. Once you confirm, we will email you when a spot opens.` },
    { kind: "p", text: `If you did not ask to join the ${name} waitlist, ignore this email and you will hear nothing more from us.` },
  ];
  return layout(`Confirm your email for the ${name} waitlist`, blocks, ctx);
}

const RENDERERS: Record<Template, (payload: Json, ctx: EmailContext) => RenderedEmail> = {
  payment_confirmation: paymentConfirmation,
  guides: guidesEmail,
  window_open: windowOpen,
  window_closing: windowClosing,
  delivery_reminder: deliveryReminder,
  out_for_delivery: outForDelivery,
  delivered,
  week1_checkin: week1Checkin,
  credit_unlocked: creditUnlocked,
  waitlist_spot_open: waitlistSpotOpen,
};

export function render(template: string, payload: Json | null | undefined, ctx: EmailContext): RenderedEmail {
  const fn = RENDERERS[template as Template];
  if (!fn) throw new Error(`unknown email template: ${template}`);
  return fn(payload ?? {}, ctx);
}
