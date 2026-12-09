// Formatting helpers shared by emails and payments.
// Dependency-free on purpose: the same logic is mirrored in the browser.

// deno-lint-ignore no-explicit-any
export type Json = Record<string, any>;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** 64000 -> "$640", 1350 -> "$13.50". All prices are Canadian dollars. */
export function money(cents: number | string | null | undefined): string {
  const n = Math.round(Number(cents ?? 0));
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  const dollars = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = abs % 100;
  return `${sign}$${dollars}${rest === 0 ? "" : "." + String(rest).padStart(2, "0")}`;
}

function parseDateOnly(value: string): { y: number; m: number; d: number; dow: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return { y, m: mo, d, dow };
}

/** "2027-01-05" -> "Tuesday, January 5, 2027". A calendar date, so no timezone is involved. */
export function longDate(value: string): string {
  const p = parseDateOnly(value);
  if (!p) return String(value ?? "");
  return `${WEEKDAYS[p.dow]}, ${MONTHS[p.m - 1]} ${p.d}, ${p.y}`;
}

/** "2026-12-27" -> "December 27, 2026" */
export function dateNoWeekday(value: string): string {
  const p = parseDateOnly(value);
  if (!p) return String(value ?? "");
  return `${MONTHS[p.m - 1]} ${p.d}, ${p.y}`;
}

/** "2027-01-05" -> "Tuesday, January 5" */
export function dayAndDate(value: string): string {
  const p = parseDateOnly(value);
  if (!p) return String(value ?? "");
  return `${WEEKDAYS[p.dow]}, ${MONTHS[p.m - 1]} ${p.d}`;
}

/** ISO weekday number (1 = Monday ... 7 = Sunday) -> "Tuesday" */
export function weekdayName(isodow: number): string {
  return WEEKDAYS[((Number(isodow) % 7) + 7) % 7];
}

/** The weekly rhythm from the schedule settings, e.g. { delivery: "Tuesday", open: "Wednesday", close: "Friday" }. */
export function weekRhythm(schedule: Json | null | undefined): { delivery: string; open: string; close: string } {
  const dow = Number(schedule?.delivery_isodow ?? 2);
  const open = Number(schedule?.open_days_before ?? 6);
  const close = Number(schedule?.close_days_before ?? 4);
  return {
    delivery: weekdayName(dow),
    open: weekdayName(dow - (open % 7) + 7),
    close: weekdayName(dow - (close % 7) + 7),
  };
}

function zonedParts(instant: string | Date, timeZone: string): Record<string, string> | null {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, weekday: "long", year: "numeric", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(date);
  const out: Record<string, string> = {};
  for (const p of parts) out[p.type] = p.value;
  return out;
}

/** An instant shown in Winnipeg time: "Friday, January 1 at 11:59 p.m." */
export function localDateTime(instant: string | Date, timeZone = "America/Winnipeg"): string {
  const p = zonedParts(instant, timeZone);
  if (!p) return String(instant ?? "");
  const ampm = /p/i.test(p.dayPeriod ?? "") ? "p.m." : "a.m.";
  return `${p.weekday}, ${p.month} ${p.day} at ${p.hour}:${p.minute} ${ampm}`;
}

/** An instant shown as a Winnipeg calendar date: "July 27, 2027" */
export function localDate(instant: string | Date, timeZone = "America/Winnipeg"): string {
  const p = zonedParts(instant, timeZone);
  if (!p) return String(instant ?? "");
  return `${p.month} ${p.day}, ${p.year}`;
}

/** The plan that carries the founding offer. */
export function foundingPlan(site: Json): Json | null {
  const plans: Json[] = Array.isArray(site?.plans) ? site.plans : [];
  return plans.find((p) => p.founding) ??
    plans.find((p) => p.slug === site?.founding?.plan_slug) ?? null;
}

/** The values behind {placeholders} in settings text, all taken from get_site(). */
export function placeholders(site: Json): Record<string, string> {
  const f: Json = site?.founding ?? {};
  const plan = foundingPlan(site);
  const out: Record<string, string> = {};
  const set = (key: string, value: unknown) => {
    if (value !== null && value !== undefined && value !== "") out[key] = String(value);
  };
  set("cap", f.cap ?? f.status?.cap);
  set("weeks", f.commitment_weeks);
  set("lock_months", f.price_lock_months);
  set("min_guests", f.credit_min_guests);
  set("expiry_months", f.credit_expiry_months);
  if (f.credit_cents != null) set("credit", money(f.credit_cents));
  if (f.deadline) set("deadline", dateNoWeekday(f.deadline));
  if (site?.delivery?.fee_cents != null) set("delivery_fee", money(site.delivery.fee_cents));
  if (plan) {
    set("plan", plan.name);
    set("meals", plan.meals_per_week);
    set("week_price", money(plan.week_cents));
    set("per_meal", money(plan.price_per_meal_cents));
    const upfront = f.upfront_cents ??
      (f.commitment_weeks != null ? Number(f.commitment_weeks) * Number(plan.week_cents) : null);
    if (upfront != null) set("upfront", money(upfront));
  }
  return out;
}

/** Replaces {placeholders} in settings text. Unknown placeholders are left as written. */
export function fill(text: string | null | undefined, site: Json): string {
  const values = placeholders(site);
  return String(text ?? "").replace(/\{([a-z_]+)\}/g, (whole, key) => key in values ? values[key] : whole);
}
