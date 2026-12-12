/* The page a container's QR code opens: ingredients, allergens, reheat steps, best-before. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h, id = F.param("id");
  var isDate = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || ""); };
  if (!/^[0-9a-f-]{36}$/i.test(id || "")) { F.set("#dish", h("p", { text: "We could not find that dish." })); return; }
  F.rpc("get_dish", { p_id: id }).then(function (d) {
    if (!d) { F.set("#dish", h("p", { text: "We could not find that dish." })); return; }
    document.title = d.name + " | FAMESA Ready";
    var made = F.param("made"), bb = F.param("bb");
    F.set("#dish", [
      h("span", { class: "tag", text: d.slot_label }),
      h("h1", { text: d.name, style: "margin-top:12px;font-size:2rem" }),
      d.description ? h("p", { class: "lead", text: d.description }) : null,
      h("div", { class: "card stack", style: "margin-top:16px" }, [
        d.ingredients ? h("p", {}, [h("b", { text: "Ingredients: " }), d.ingredients]) : null,
        h("p", { class: "contains", style: "font-weight:600", text: F.containsLine(d) }),
        d.eat_first ? h("p", {}, [h("b", { text: "Eat first: " }), d.eat_first.label + " (" + d.eat_first.text.toLowerCase() + ")"]) : null,
        isDate(made) ? h("p", {}, [h("b", { text: "Made: " }), F.plainDate(made)]) : null,
        isDate(bb) ? h("p", {}, [h("b", { text: "Best before: " }), F.plainDate(bb)]) : h("p", { class: "muted", text: "The best-before date is printed on your container label." })
      ]),
      d.reheat_steps ? h("div", { class: "card", style: "margin-top:16px" }, [h("h2", { text: "Reheat" })].concat(d.reheat_steps.split(/\r?\n/).filter(Boolean).map(function (l) { return h("p", { text: l }); }))) : null,
      d.calories ? h("p", { class: "small muted", style: "margin-top:14px", text: [d.calories + " cal", d.protein_g != null ? d.protein_g + " g protein" : null, d.carbs_g != null ? d.carbs_g + " g carbs" : null, d.fat_g != null ? d.fat_g + " g fat" : null].filter(Boolean).join(" · ") }) : null,
      h("div", { class: "btn-row" }, [h("a", { class: "btn btn--ghost", href: "guides.html", text: "Reheat and storage guide" })])
    ]);
  }).catch(function (e) { F.fail("#dish", e); });
});
