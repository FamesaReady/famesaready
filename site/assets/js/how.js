/* How It Works: remove every ordering doubt in 30 seconds. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h;
  F.site().then(function (s) {
    var sch = s.schedule, day = function (back) { return F.weekday("2027-01-05", -back); };
    F.set("#steps", [
      h("li", {}, [h("h3", { text: "Pick " + day(sch.open_days_before) + " to " + day(sch.close_days_before) }), h("p", { text: "The order window opens every " + day(sch.open_days_before) + " for the following " + day(0) + ". Pick your meals from the month's eight dishes. Picks lock when the window closes on " + day(sch.close_days_before) + "." })]),
      h("li", {}, [h("h3", { text: "We cook" }), h("p", { text: "One chef, one cook session, one menu. Your meals are made fresh for the week and labelled for you." })]),
      h("li", {}, [h("h3", { text: "Delivered " + day(0) }), h("p", { text: "Every " + day(0) + ", to your door in Winnipeg. You get a reminder the day before and a notice when your box is out and when it lands." })])
    ]);
    F.set("#delivery-rule", F.money(s.delivery.fee_cents) + " flat per delivery. Free on orders over " + F.money(s.delivery.free_over_cents) + ". The fee is shown on every plan and again before you pay.");
    F.set("#delivery-area", "Winnipeg addresses only at launch.");
    F.set("#kitchen", "Every meal is cooked in a commercial kitchen in Winnipeg" + (s.brand.kitchen ? " (" + s.brand.kitchen + ")" : "") + ".");
    F.set("#eat-first-intro", "One delivery day means your last meals are eaten later in the week. So every dish carries an eat-first order.");
    F.set("#eat-first", s.eat_first.map(function (e) { return h("div", { class: "card" }, [h("h3", { text: e.label }), h("p", { text: e.text })]); }));
  }).catch(function (e) { F.fail("#steps", e); });
});
