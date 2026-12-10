/* Home / Offer: sell Founding 24 before it closes. Everything shown comes from get_site().
   How many spots are left is never shown to visitors. That number is in Admin only. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h;
  F.site().then(function (s) {
    var f = s.founding, st = f.status, fp = s.plans.filter(function (p) { return p.founding; })[0];
    var open = st.open && s.checkout_open;

    F.set("#teaser", s.brand.teaser + " · Winnipeg");
    F.set("#headline", st.open ? f.headline : s.brand.positioning);
    F.set("#sub", (st.open ? s.brand.positioning + " " : "") + (s.brand.lines || []).join(" "));

    // When the offer ends. The limit is stated; how many spots are left is not.
    if (st.open) {
      F.set("#offer-ends", h("div", { class: "offer-ends" }, [
        h("strong", { text: "Ends " + F.plainDate(st.deadline) }),
        h("span", { text: "Or when all " + f.cap + " spots are taken, whichever comes first." })
      ]));
    } else if (st.reason === "full" || st.reason === "deadline") {
      F.set("#offer-ends", h("div", { class: "offer-ends" }, [
        h("strong", { text: f.name + " is closed." }),
        h("span", { text: st.reason === "full" ? "All " + f.cap + " spots are taken." : "The offer ended " + F.plainDate(st.deadline) + "." })
      ]));
    }

    if (st.open) {
      F.$("#offer").hidden = false;
      F.set("#offer-name", f.name);
      F.set("#terms", (f.terms || []).map(function (t) { return h("li", {}, [h("b", { text: t.label }), h("span", { text: F.fill(t.text, s) })]); }));
      var credit = (f.terms || []).filter(function (t) { return /credit/i.test(t.label); })[0];
      if (credit) {
        F.$("#credit").hidden = false;
        F.set("#credit-title", F.money(f.credit_cents) + " toward a private dinner.");
        F.set("#credit-text", F.fill(credit.text, s));
        if (s.brand.family_table_url) F.set("#ft-link", h("a", { href: s.brand.family_table_url, rel: "noopener", text: "Visit FAMESA Family Table (private dining)" }));
      }
    }

    // Three plans. The Founding 24 mark is on its plan only.
    F.set("#plans-note", "All three are weekly subscriptions" + (st.open ? ". " + f.name + " applies to " + fp.name + " only." : "."));
    F.set("#plans", s.plans.map(function (p) {
      var isF = p.founding && st.open;
      return h("div", { class: "card plan" + (isF ? " plan--founding" : "") }, [
        h("div", {}, isF ? h("span", { class: "tag tag--red", text: f.name }) : h("span", { class: "tag tag--cream", text: "Weekly plan" })),
        h("h3", { text: p.name }),
        h("div", { class: "price" }, [F.money(p.week_cents), h("small", { text: " a week" })]),
        h("dl", {}, [
          h("dt", { text: "Meals a week" }), h("dd", { text: String(p.meals_per_week) }),
          h("dt", { text: "Per meal" }), h("dd", { text: F.money(p.price_per_meal_cents) }),
          h("dt", { text: "Delivery" }), h("dd", { text: p.delivery_fee_cents ? F.money(p.delivery_fee_cents) : "Free delivery" }),
          h("dt", { text: "Weekly total" }), h("dd", { text: F.money(p.week_total_cents) })
        ]),
        isF ? h("p", { class: "small", style: "margin-top:10px", text: f.name + ": " + f.commitment_weeks + " weeks upfront, " + F.money(f.upfront_cents) + ". Free delivery for the first month." }) : null
      ]);
    }));
    F.set("#delivery-rule", F.money(s.delivery.fee_cents) + " flat per delivery. Free on orders over " + F.money(s.delivery.free_over_cents) + ". All prices in Canadian dollars.");

    F.set("#guarantee", [h("h2", { text: s.guarantee.title }), h("p", { text: F.fill(s.guarantee.text, s) })]);

    var sch = s.schedule, day = function (back) { return F.weekday("2027-01-05", -back); };   // any Tuesday: only weekday names are used
    F.set("#steps", [
      h("li", {}, [h("h3", { text: "Pick " + day(sch.open_days_before) + " to " + day(sch.close_days_before) }), h("p", { text: "Choose your meals from the month's eight dishes." })]),
      h("li", {}, [h("h3", { text: "We cook" }), h("p", { text: "Chef-made in a commercial kitchen in Winnipeg." })]),
      h("li", {}, [h("h3", { text: "Delivered " + day(0) }), h("p", { text: "To your door, labelled and ready for the week." })])
    ]);

    // One order button.
    var btn = F.$("#order-btn"), text = F.$("#bar-text");
    if (open) {
      F.set(text, [f.name + ": " + F.money(f.upfront_cents) + " for " + f.commitment_weeks + " weeks", h("small", { text: "Ends " + F.plainDate(st.deadline) })]);
      btn.textContent = "Get my spot"; btn.href = "checkout.html?plan=" + encodeURIComponent(fp.slug) + "&founding=1";
    } else if (s.checkout_open && s.capacity_open) {
      var low = s.plans.reduce(function (m, p) { return Math.min(m, p.week_cents); }, Infinity);
      F.set(text, ["Weekly plans from " + F.money(low), h("small", { text: s.brand.teaser })]);
      btn.textContent = "Start my order"; btn.href = "checkout.html";
    } else {
      F.set(text, [s.checkout_open ? "All spots are taken" : s.brand.teaser, h("small", { text: "We email you when a spot opens." })]);
      btn.textContent = "Join the waitlist";
      btn.href = "waitlist.html?reason=" + (s.checkout_open ? (st.reason === "deadline" ? "after_deadline" : "founding_full") : "checkout_not_open");
    }
    F.$("#order-bar").hidden = false;
  }).catch(function (e) {
    F.set("#teaser", "FAMESA Ready"); F.set("#headline", "Winnipeg's premium everyday meals.");
    F.fail("#page-error", e);
  });
});
