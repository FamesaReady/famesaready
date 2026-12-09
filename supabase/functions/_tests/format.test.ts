import { assertEquals } from "./assert.ts";
import { dateNoWeekday, dayAndDate, fill, localDate, localDateTime, longDate, money, placeholders, weekRhythm } from "../_shared/format.ts";
import fixtures from "./fixtures.json" with { type: "json" };

const site = fixtures.site;

Deno.test("money: whole dollars have no decimals, cents are kept", () => {
  assertEquals(money(64000), "$640");
  assertEquals(money(1350), "$13.50");
  assertEquals(money(800), "$8");
  assertEquals(money(25000), "$250");
  assertEquals(money(1536000), "$15,360");
  assertEquals(money(5), "$0.05");
  assertEquals(money(0), "$0");
  assertEquals(money("16800"), "$168");
});

Deno.test("dates: calendar dates are formatted without timezone drift", () => {
  assertEquals(longDate("2027-01-05"), "Tuesday, January 5, 2027");
  assertEquals(longDate("2026-12-27"), "Sunday, December 27, 2026");
  assertEquals(dateNoWeekday("2026-12-27"), "December 27, 2026");
  assertEquals(dayAndDate("2027-01-12"), "Tuesday, January 12");
  assertEquals(longDate("not a date"), "not a date");
});

Deno.test("times: instants are shown in the given timezone", () => {
  assertEquals(localDateTime("2027-01-02T05:59:59+00:00", "America/Regina"), "Friday, January 1 at 11:59 p.m.");
  assertEquals(localDateTime("2027-01-01T15:05:00Z", "America/Regina"), "Friday, January 1 at 9:05 a.m.");
  assertEquals(localDate("2027-07-27T14:00:00Z", "America/Winnipeg"), "July 27, 2027");
  // Winnipeg: the weekday and date must be Friday, January 1 whatever the offset rules are.
  const w = localDateTime(fixtures.emails.find((e) => e.template === "window_open")!.payload.closes_at as string);
  assertEquals(/^Friday, January 1 at \d{1,2}:59 p\.m\.$/.test(w), true, w);
});

Deno.test("week rhythm comes from the schedule settings", () => {
  assertEquals(weekRhythm(site.schedule), { delivery: "Tuesday", open: "Wednesday", close: "Friday" });
});

Deno.test("fill: every placeholder used in settings text is replaced from get_site()", () => {
  assertEquals(placeholders(site), {
    cap: "24", weeks: "4", lock_months: "12", min_guests: "4", expiry_months: "6", credit: "$250",
    deadline: "December 27, 2026", delivery_fee: "$8", plan: "Weekly Ready", meals: "8",
    week_price: "$160", per_meal: "$20", upfront: "$640",
  });
  const all = "{cap} {plan} {meals} {week_price} {per_meal} {weeks} {upfront} {lock_months} {delivery_fee} {credit} {min_guests} {expiry_months} {deadline}";
  assertEquals(fill(all, site), "24 Weekly Ready 8 $160 $20 4 $640 12 $8 $250 4 6 December 27, 2026");
  assertEquals(fill("Keep {unknown_thing} as written", site), "Keep {unknown_thing} as written");
  assertEquals(fill(null, site), "");
});

Deno.test("fill: the seeded offer terms and guarantee leave no placeholder behind", () => {
  for (const t of site.founding.terms) {
    const out = fill(t.text, site);
    assertEquals(/\{[a-z_]+\}/.test(out), false, out);
  }
  assertEquals(fill(site.founding.terms[2].text, site), "4 weeks, paid upfront: $640 in one payment.");
  assertEquals(fill(site.founding.terms[7].text, site), "Ends December 27, 2026, or when all 24 spots are taken, whichever comes first.");
  assertEquals(fill(site.guarantee.text, site), site.guarantee.text);
});

Deno.test("fill: an admin price change flows into the text", () => {
  const changed = structuredClone(site);
  const plan = changed.plans.find((p) => p.founding)!;
  plan.price_per_meal_cents = 2150; plan.week_cents = 17200;
  changed.founding.upfront_cents = 68800;
  assertEquals(fill("{per_meal} a meal, {week_price} a week, {upfront} upfront", changed), "$21.50 a meal, $172 a week, $688 upfront");
});
