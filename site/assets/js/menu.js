/* This Month's Menu: make the 8 dishes easy to choose. Dishes are admin-filled only. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h;
  Promise.all([F.site(), F.rpc("get_menu")]).then(function (r) {
    var s = r[0], menu = r[1];
    if (menu && menu.announced && menu.dishes.length) {
      // Announced: names and descriptions are public. Picking opens when the menu is published.
      F.set("#menu-title", F.monthName(menu.month) + ": eight dishes, all month.");
      F.set("#menu", [
        h("div", { class: "grid grid--2" }, menu.dishes.map(function (d) {
          return h("article", { class: "card dish" }, [
            h("div", {}, [h("span", { class: "tag", text: d.slot_label })]),
            h("h3", { text: d.name }),
            d.description ? h("p", { class: "meta", text: d.description }) : null
          ]);
        })),
        h("p", { class: "small muted", style: "margin-top:16px", text: "Ingredients and allergen details are added here as they are confirmed. If you have a food allergy, ask us before you order." })
      ]);
    } else if (menu && menu.dishes.length) {
      F.set("#menu-title", F.monthName(menu.month) + ": eight dishes, all month.");
      F.set("#menu", h("div", { class: "grid grid--2" }, menu.dishes.map(function (d) { return F.dishCard(d); })));
    } else {
      F.set("#menu", [
        h("div", { class: "callout callout--cream" }, [h("h2", { text: "The menu is being set." }), h("p", { text: "The dishes for " + s.brand.teaser.replace(/^Coming\s+/i, "") + " will be posted here. Every month has the same eight slots:" })]),
        h("div", { class: "grid grid--3" }, F.SLOTS.map(function (x) {
          return h("div", { class: "card slot-empty" }, [h("span", { class: "tag", text: x[1] + (x[1] === 1 ? " dish" : " dishes") }), h("h3", { text: x[0], style: "margin-top:10px" }), h("p", { class: "small", text: x[2] })]);
        }))
      ]);
    }
    // Tier note: every plan picks from the same eight dishes. Larger plans repeat dishes.
    var count = menu && menu.dishes.length ? menu.dishes.length : 8;
    F.set("#tier-note", s.plans.map(function (p) { return p.name + " picks " + p.meals_per_week; }).join(", ") +
      ", all from the same " + count + " dishes." +
      s.plans.filter(function (p) { return p.meals_per_week > count; }).map(function (p) { return " " + p.name + " includes repeats."; }).join(""));
    F.set("#eat-first", s.eat_first.map(function (e) { return h("div", { class: "card" }, [h("h3", { text: e.label }), h("p", { text: e.text })]); }));
  }).catch(function (e) { F.fail("#menu", e); });
});
