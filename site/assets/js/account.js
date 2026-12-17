/* Account: this Tuesday's delivery, picks, order window countdown, payments and the credit tracker.
   Sign-in is an emailed one-time code. No password. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h;
  var root = F.$("#account"), bar = F.$("#pick-bar");
  var S = { site: null, acct: null, picker: null, editing: false, tick: null };

  function msg(text, ok) {
    F.set("#msg", text ? h("div", { class: "form-msg" + (ok ? " form-msg--ok" : ""), style: "margin-bottom:16px", text: text }) : null);
    if (text) F.$("#msg").scrollIntoView({ block: "center" });
  }
  function card(title, kids, attrs) {
    return h("section", Object.assign({ class: "card stack" }, attrs || {}), [h("h2", { text: title, style: "font-size:1.25rem;margin:0" })].concat(kids));
  }
  function busy(btn, on, label) { btn.disabled = on; if (label) btn.textContent = label; }

  // ---------------------------------------------------------------- sign in
  function signIn(prefillEmail) {
    bar.hidden = true;
    var email = h("input", { id: "si-email", type: "email", autocomplete: "email", inputmode: "email", required: true, value: prefillEmail || "" });
    var form = h("form", { class: "form", novalidate: true }, [
      h("h1", { text: "Your account", style: "font-size:1.8rem;margin-bottom:0" }),
      h("p", { class: "lead", text: "Enter the email you ordered with. We send you a one-time code. No password." }),
      h("div", { class: "field" }, [h("label", { for: "si-email", text: "Email" }), email]),
      h("button", { class: "btn", type: "submit", id: "si-send", text: "Email me a code" })
    ]);
    root.replaceChildren(form);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = email.value.trim().toLowerCase();
      if (!F.fieldError(email, /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? "" : "Please enter a valid email address.")) { email.focus(); return; }
      var btn = F.$("#si-send"); busy(btn, true, "Sending");
      F.sb.auth.signInWithOtp({ email: v, options: { shouldCreateUser: true } }).then(function (r) {
        if (r.error) throw r.error;
        msg(null); codeStep(v);
      }).catch(function (e) {
        busy(btn, false, "Email me a code");
        msg(e && e.status === 429 ? "Please wait a minute before asking for another code." : "We could not send a code. Please try again.");
      });
    });
  }
  function codeStep(email) {
    var code = h("input", { id: "si-code", type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 8, required: true });
    var form = h("form", { class: "form", novalidate: true }, [
      h("h1", { text: "Check your email", style: "font-size:1.8rem;margin-bottom:0" }),
      h("p", { class: "lead", text: "We sent a code to " + email + ". Enter it here." }),
      h("div", { class: "field" }, [h("label", { for: "si-code", text: "Code" }), code]),
      h("div", { class: "btn-row" }, [
        h("button", { class: "btn", type: "submit", id: "si-verify", text: "Sign in" }),
        h("button", { class: "btn btn--ghost", type: "button", text: "Use a different email", onclick: function () { msg(null); signIn(email); } })
      ])
    ]);
    root.replaceChildren(form);
    code.focus();
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = code.value.replace(/\D/g, "");
      if (!F.fieldError(code, v.length >= 6 ? "" : "Enter the code from your email.")) return;
      var btn = F.$("#si-verify"); busy(btn, true, "Signing in");
      F.sb.auth.verifyOtp({ email: email, token: v, type: "email" }).then(function (r) {
        if (r.error) throw r.error;
        msg(null); load();
      }).catch(function () {
        busy(btn, false, "Sign in");
        F.fieldError(code, "That code did not work. Check it, or ask for a new one.");
      });
    });
  }
  function signOut() { F.sb.auth.signOut().then(function () { msg(null); signIn(); }); }

  // ---------------------------------------------------------------- next delivery
  function itemsList(order) {
    return h("ul", { style: "margin:0;padding-left:1.2em" }, order.items.map(function (i) {
      return h("li", {}, [i.quantity + " x " + i.name, i.eat_first ? h("span", { class: "small muted", text: "  Eat " + i.eat_first.label.toLowerCase() }) : null]);
    }));
  }
  function statusText(o) {
    if (o.status === "out_for_delivery") return "Out for delivery today";
    if (o.status === "delivered") return "Delivered";
    return "Confirmed";
  }
  function nextDelivery() {
    var a = S.acct, o = a.next_order, s = S.site;
    if (!o) {
      return card("Next delivery", [h("p", { text: a.subscription.status === "active"
        ? "Nothing is scheduled yet. We email you when your next week is ready."
        : "Your subscription has ended. Thank you for eating with us." })]);
    }
    var kids = [
      h("p", { style: "font:500 1.35rem var(--font-head);margin:0", text: F.longDate(o.delivery_date) }),
      h("dl", { class: "kv" }, [
        h("dt", { text: "Status" }), h("dd", { text: statusText(o) }),
        h("dt", { text: "Deliver to" }), h("dd", { text: (o.address.unit ? o.address.unit + "-" : "") + o.address.line1 + ", " + (o.address.city || "Winnipeg") + " " + o.address.postal_code }),
        h("dt", { text: "Meals" }), h("dd", { text: String(o.meals_total) })
      ])
    ];
    var pickMount = h("div", { id: "picker" });
    if (o.window_state === "upcoming") {
      kids.push(h("div", { class: "callout callout--cream" }, [
        h("p", { class: "small muted", style: "margin:0", text: "Order window opens in" }),
        h("p", { class: "countdown", "data-until": o.window_opens_at, text: F.countdown(o.window_opens_at) }),
        h("p", { class: "small", text: "Opens " + F.whenEnd(o.window_opens_at) + ". Closes " + F.whenEnd(o.window_closes_at) + "." })
      ]));
      if (o.items.length) kids.push(h("h3", { text: "Your picks", style: "font-size:1.05rem" }), itemsList(o));
    } else if (o.window_state === "open" && o.status === "paid") {
      kids.push(h("div", { class: "callout callout--cream" }, [
        h("p", { class: "small muted", style: "margin:0", text: "Order window closes in" }),
        h("p", { class: "countdown", "data-until": o.window_closes_at, text: F.countdown(o.window_closes_at) }),
        h("p", { class: "small", text: "Closes " + F.whenEnd(o.window_closes_at) + "." })
      ]));
      if (!a.next_menu) {
        kids.push(h("p", { text: "This month's menu is being set. We email you as soon as you can pick." }));
      } else if (o.items.length && !S.editing) {
        kids.push(h("h3", { text: "Your picks", style: "font-size:1.05rem" }), itemsList(o),
          h("div", { class: "btn-row" }, [h("button", { class: "btn btn--ghost", type: "button", text: "Change my picks", onclick: function () { S.editing = true; render(); F.$("#picker").scrollIntoView(); } })]));
      } else {
        kids.push(h("h3", { text: "Pick " + o.meals_total + " meals", style: "font-size:1.05rem" }));
        if (a.can_repeat && !o.items.length) kids.push(h("div", {}, [
          h("button", { class: "btn", type: "button", id: "repeat", text: "Repeat my last week", onclick: repeat }),
          h("p", { class: "small muted", style: "margin-top:6px", text: "One tap. Same meals as your last delivery." })
        ]));
        kids.push(pickMount);
        S.pickMount = pickMount;
      }
    } else {
      if (o.items.length) kids.push(h("h3", { text: "Your picks", style: "font-size:1.05rem" }), itemsList(o), h("p", { class: "small muted", text: "The order window has closed. Picks are locked for this delivery." }));
      else kids.push(h("div", { class: "callout callout--warn" }, [h("p", { text: "The order window closed before picks were made. We will choose a balanced set for you and confirm by email." + (s.brand.support_email ? " Questions: " + s.brand.support_email : "") })]));
    }
    return card("Next delivery", kids, { id: "next" });
  }
  function mountPicker() {
    var a = S.acct, o = a.next_order;
    S.picker = null; bar.hidden = true;
    if (!S.pickMount || !document.body.contains(S.pickMount)) return;
    var initial = {};
    o.items.forEach(function (i) { initial[i.dish_id] = i.quantity; });
    var save = F.$("#pick-save");
    S.picker = F.picker(S.pickMount, a.next_menu, o.meals_total, initial, { maxPerDish: a.max_per_dish, myAllergens: a.customer.allergen_flags, onChange: function (picks, total) {
      F.set("#pick-count", [total + " of " + o.meals_total + " picked", h("small", { text: total === o.meals_total ? "Ready to save" : (o.meals_total - total) + " to go. Repeats are fine." })]);
      save.disabled = total !== o.meals_total;
    } });
    bar.hidden = false;
  }
  function pickError(r) {
    switch (r.error) {
      case "window_closed": return "The order window has closed for this delivery.";
      case "window_not_open": return "The order window is not open yet.";
      case "dish_sold_out": return (r.dish || "One dish") + " has sold out for this week. Please choose another.";
      case "order_locked": return "This delivery is already on its way.";
      case "menu_not_published": return "This month's menu is not ready yet.";
      case "nothing_to_repeat": return "There is no earlier week to repeat yet.";
      default: return "Please check your picks and try again.";
    }
  }
  F.$("#pick-save").addEventListener("click", function () {
    var btn = this; if (!S.picker) return;
    busy(btn, true, "Saving");
    F.rpc("save_picks", { p_order: S.acct.next_order.id, p_items: S.picker.get() }).then(function (r) {
      busy(btn, false, "Save picks");
      if (!r.ok) { msg(pickError(r)); return load(true); }
      S.editing = false;
      load(true).then(function () { msg("Picks saved. You can change them until the window closes.", true); });
    }).catch(function () { busy(btn, false, "Save picks"); msg("We could not save your picks. Please try again."); });
  });
  function repeat() {
    var btn = F.$("#repeat"); busy(btn, true, "One moment");
    F.rpc("repeat_last_week", { p_order: S.acct.next_order.id }).then(function (r) {
      if (r.ok) { S.editing = false; return load(true).then(function () { msg("Done. Same meals as your last week.", true); }); }
      busy(btn, false, "Repeat my last week");
      if ((r.error === "menu_changed" || r.error === "dish_sold_out") && r.items && S.picker) {
        var cap = S.acct.next_order.meals_total, used = 0;
        S.picker.set(r.items.filter(function (i) { var ok = used + i.quantity <= cap; if (ok) used += i.quantity; return ok; }));
        msg(r.error === "menu_changed" ? "The menu has changed since your last week. We filled in what carried over. Please pick the rest." : pickError(r));
        return;
      }
      msg(pickError(r));
    }).catch(function () { busy(btn, false, "Repeat my last week"); msg("We could not repeat your last week. Please pick below."); });
  }

  // ---------------------------------------------------------------- credit tracker
  function credit() {
    var c = S.acct.credit; if (!c) return null;
    var s = S.site, f = s.founding, kids = [];
    var segs = []; for (var i = 0; i < c.weeks_needed; i++) segs.push(h("span", { class: i < c.weeks_done ? "on" : "" }));
    kids.push(h("p", { style: "font:500 1.6rem var(--font-head);margin:0", text: F.money(c.amount_cents) }));
    if (c.status === "locked") {
      kids.push(h("div", { class: "credit-bar", style: "grid-template-columns:repeat(" + c.weeks_needed + ",1fr)", role: "img", "aria-label": c.weeks_done + " of " + c.weeks_needed + " weeks complete" }, segs),
        h("p", { text: c.weeks_done + " of " + c.weeks_needed + " weeks complete. Your credit unlocks after " + c.weeks_needed + " paid weeks." }));
    } else if (c.status === "unlocked") {
      kids.push(h("p", {}, [h("span", { class: "tag", text: "Unlocked" }), " Use it by " + F.dateOf(c.expires_at) + "."]));
      var url = F.safeUrl(c.book_url);
      kids.push(h("div", { class: "btn-row" }, [url
        ? h("a", { class: "btn", href: url, rel: "noopener", text: "Book a private dinner" })
        : (s.brand.support_email ? h("a", { class: "btn", href: "mailto:" + s.brand.support_email + "?subject=" + encodeURIComponent("Private dining credit"), text: "Book a private dinner" }) : null)]));
    } else if (c.status === "redeemed") {
      kids.push(h("p", { text: "Used" + (c.redeemed_at ? " on " + F.dateOf(c.redeemed_at) : "") + ". Thank you." }));
    } else {
      kids.push(h("p", { class: "muted", text: "This credit expired" + (c.expires_at ? " on " + F.dateOf(c.expires_at) : "") + "." }));
    }
    kids.push(h("p", { class: "small muted", text: "Toward a FAMESA Family Table private dinner for " + c.min_guests + " or more guests. One per household. Expires " + f.credit_expiry_months + " months after it unlocks." }));
    return card("Private dining credit", kids, { id: "credit" });
  }

  // ---------------------------------------------------------------- plan and payments
  function subscription() {
    var sub = S.acct.subscription, f = S.site.founding, n = sub.next_charge, rows = [];
    rows.push(h("dt", { text: "Plan" }), h("dd", {}, [sub.plan.name + ", " + sub.plan.meals_per_week + " meals a week", sub.is_founding ? h("span", { class: "tag tag--red", style: "margin-left:8px", text: f.name + " #" + sub.founding_number }) : null]));
    rows.push(h("dt", { text: "Weeks paid" }), h("dd", { text: String(sub.weeks_paid) }));
    if (sub.price_lock_until) rows.push(h("dt", { text: "Price lock" }), h("dd", { text: F.money(sub.plan.price_per_meal_cents) + " a meal until " + F.plainDate(sub.price_lock_until) }));
    if (sub.free_delivery_until) rows.push(h("dt", { text: "Free delivery" }), h("dd", { text: "Through " + F.plainDate(sub.free_delivery_until) }));
    if (n && sub.status === "active") rows.push(h("dt", { text: "Next week" }), h("dd", { text: F.money(n.total_cents) + " for " + F.dayDate(n.delivery_date) + (n.delivery_fee_cents ? " (includes " + F.money(n.delivery_fee_cents) + " delivery)" : " (free delivery)") }));
    if (sub.status !== "active") rows.push(h("dt", { text: "Status" }), h("dd", { text: "Ended" }));
    return card("Your plan", [h("dl", { class: "kv" }, rows)]);
  }
  function payments() {
    var p = S.acct.payments;
    var label = { paid: "Paid", failed: "Failed", refunded: "Refunded", needs_refund: "Refund in progress" };
    return card("Payment history", [p.length ? h("table", { class: "plain" }, [
      h("thead", {}, h("tr", {}, [h("th", { text: "Date" }), h("th", { text: "For" }), h("th", { text: "Amount" }), h("th", { text: "Status" })])),
      h("tbody", {}, p.map(function (x) { return h("tr", {}, [h("td", { text: F.dateOf(x.paid_at || x.created_at) }), h("td", { text: x.description || "" }), h("td", { text: F.money(x.amount_cents) }), h("td", { text: label[x.status] || x.status })]); }))
    ]) : h("p", { class: "muted", text: "No payments yet." })]);
  }

  // ---------------------------------------------------------------- past deliveries, ratings, guarantee
  function stars(order, item) {
    var wrap = h("span", { class: "stars", role: "group", "aria-label": "Rate " + item.name });
    function draw(r) {
      wrap.replaceChildren.apply(wrap, [1, 2, 3, 4, 5].map(function (n) {
        return h("button", { type: "button", class: n <= (r || 0) ? "on" : "", "aria-label": n + (n === 1 ? " star" : " stars"), "aria-pressed": n === r ? "true" : "false", text: "★",
          onclick: function () { draw(n); F.rpc("rate_dish", { p_order: order.id, p_dish: item.dish_id, p_rating: n }).then(function (res) { if (!res.ok) { draw(r); msg("We could not save that rating."); } else item.rating = n; }).catch(function () { draw(r); }); } });
      }));
    }
    draw(item.rating);
    return wrap;
  }
  function report(order, item, cell) {
    var reason = h("textarea", { id: "r-" + order.id + item.dish_id, maxlength: 1000, rows: 2 });
    var box = h("div", { class: "field", style: "margin-top:8px" }, [
      h("label", { for: reason.id, text: "What was wrong with it? (optional)" }), reason,
      h("div", { class: "btn-row" }, [
        h("button", { class: "btn btn--small", type: "button", text: "Send", onclick: function () {
          var b = this; busy(b, true);
          F.rpc("request_guarantee", { p_order: order.id, p_dish: item.dish_id, p_reason: reason.value }).then(function (r) {
            if (r.ok || r.error === "already_reported") F.set(cell, h("span", { class: "small muted", text: "Reported. We will be in touch about your replacement." }));
            else { busy(b, false); msg("We could not send that. Please email us instead."); }
          }).catch(function () { busy(b, false); msg("We could not send that. Please email us instead."); });
        } }),
        h("button", { class: "btn btn--small btn--ghost", type: "button", text: "Cancel", onclick: function () { draw(); } })
      ])
    ]);
    function draw() { F.set(cell, h("button", { class: "link-btn small", type: "button", text: "I did not like this meal", onclick: function () { F.set(cell, box); reason.focus(); } })); }
    return draw;
  }
  function past() {
    var list = S.acct.past.concat(S.acct.upcoming.filter(function (o) { return o.status === "delivered"; }));
    if (!list.length) return null;
    var g = S.site.guarantee;
    return card("Past deliveries", [
      h("p", { class: "small muted", text: "Rate your meals. Your ratings pick next month's Champion." })
    ].concat(list.map(function (o) {
      return h("details", { open: o === list[0] }, [
        h("summary", { style: "cursor:pointer;font:500 1.05rem var(--font-head);padding:8px 0", text: F.longDate(o.delivery_date) }),
        o.items.length ? h("div", { class: "stack" }, o.items.map(function (i) {
          var cell = h("div", {});
          var claim = (S.acct.claims || []).filter(function (c) { return c.order_id === o.id && c.dish_id === i.dish_id; })[0];
          if (claim) F.set(cell, h("span", { class: "small muted", text: claim.status === "honoured" ? "Reported. " + (claim.replacement_date ? "Your replacement is set for " + F.dayDate(claim.replacement_date) + "." : "Your replacement is arranged.") : claim.status === "declined" ? "Reported. We have replied by email." : "Reported. We will be in touch about your replacement." }));
          else report(o, i, cell)();
          return h("div", { style: "padding:8px 0;border-bottom:1px solid var(--line)" }, [h("div", {}, [h("b", { text: i.name }), i.quantity > 1 ? " x " + i.quantity : null]), stars(o, i), cell]);
        })) : h("p", { class: "muted", text: "No meal details for this delivery." })
      ]);
    })).concat([h("p", { class: "small muted" }, [h("b", { text: g.title + ". " }), F.fill(g.text, S.site)])]));
  }

  // ---------------------------------------------------------------- details
  function details() {
    var c = S.acct.customer, s = S.site;
    var f = function (id, label, type, value, attrs, hint) {
      return h("div", { class: "field" }, [h("label", { for: id, text: label }),
        type === "textarea" ? h("textarea", Object.assign({ id: id }, attrs || {}), value || "") : h("input", Object.assign({ id: id, type: type, value: value || "" }, attrs || {})),
        hint ? h("span", { class: "hint", text: hint }) : null]);
    };
    // Manitoba postal codes outside Winnipeg: the customer gives their town, kept at the start of the delivery notes.
    var TAG = new RegExp("^\\[(?:" + F.NEARBY_NOTE + "|Outside the Perimeter[^:\\]]*)(?::\\s*([^\\]]*))?\\]\\s*");
    var savedTown = ((TAG.exec(c.delivery_notes || "") || [])[1] || "").trim();
    var nearBox = h("div", { class: "field", id: "d-near", hidden: !F.nearArea(c.postal_code, s) }, [
      h("label", { for: "d-town", text: "Town or city (optional)" }),
      h("input", { id: "d-town", type: "text", value: savedTown, maxlength: 80, autocomplete: "address-level2" }),
      h("span", { class: "hint", text: "Your postal code is outside Winnipeg." })]);
    function nearToggle(e) { nearBox.hidden = !F.nearArea(e.target.value, s); }
    var form = h("form", { class: "form", novalidate: true }, [
      h("p", { class: "small muted", text: "Signed in as " + S.acct.email + ". Changes apply to deliveries whose order window is still open." }),
      f("d-phone", "Phone", "tel", c.phone, { autocomplete: "tel", inputmode: "tel" }),
      f("d-line1", "Street address", "text", c.address_line1, { autocomplete: "address-line1" }),
      h("div", { class: "row2" }, [f("d-unit", "Unit or suite (optional)", "text", c.unit, { autocomplete: "address-line2" }), f("d-postal", "Postal code", "text", c.postal_code, { autocomplete: "postal-code", maxlength: 7, oninput: nearToggle }, "Manitoba")]),
      nearBox,
      f("d-notes", "Delivery notes (optional)", "textarea", (c.delivery_notes || "").replace(TAG, ""), { maxlength: 500 }),
      h("fieldset", { class: "field" }, [h("legend", { text: "Allergies" }), h("div", { class: "checks" }, s.allergens.map(function (a) {
        return h("label", {}, [h("input", { type: "checkbox", name: "allergen", value: a.key, checked: (c.allergen_flags || []).indexOf(a.key) >= 0 }), a.label]);
      }))]),
      f("d-allergy-notes", "Anything else about allergies (optional)", "text", c.allergen_notes, { maxlength: 300 }),
      h("button", { class: "btn", type: "submit", id: "d-save", text: "Save details" })
    ]);
    function notesFor(postal) {
      var notes = F.$("#d-notes").value.trim().replace(TAG, ""), town = F.$("#d-town").value.trim();
      if (!F.nearArea(postal, s)) return notes;
      return ("[" + F.NEARBY_NOTE + (town ? ": " + town : "") + "]" + (notes ? " " + notes : "")).slice(0, 500);
    }
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var postal = F.$("#d-postal"), phone = F.$("#d-phone"), line1 = F.$("#d-line1"), ok = true;
      if (!F.fieldError(phone, phone.value.replace(/\D/g, "").length >= 10 ? "" : "Please enter a phone number with area code.")) ok = false;
      if (!F.fieldError(line1, line1.value.trim().length >= 3 ? "" : "Please enter your street address.")) ok = false;
      if (!F.fieldError(postal, !F.postalOk(postal.value) ? "Please enter a postal code like R3C 1A1." : F.inArea(postal.value, s) ? "" : !F.nearArea(postal.value, s) ? F.AREA_TEXT : "")) ok = false;
      if (!ok) return;
      var btn = F.$("#d-save"); busy(btn, true, "Saving");
      F.rpc("update_my_details", { p: { phone: phone.value.trim(), address_line1: line1.value.trim(), unit: F.$("#d-unit").value.trim(), city: "Winnipeg", postal_code: postal.value.trim(),
        delivery_notes: notesFor(postal.value), allergen_flags: [].slice.call(form.querySelectorAll("input[name=allergen]:checked")).map(function (i) { return i.value; }), allergen_notes: F.$("#d-allergy-notes").value.trim() } }).then(function (r) {
        busy(btn, false, "Save details");
        if (!r.ok) { msg(r.error === "out_of_area" ? F.AREA_TEXT : "Please check your details and try again."); return; }
        load(true).then(function () { msg("Details saved.", true); });
      }).catch(function () { busy(btn, false, "Save details"); msg("We could not save your details. Please try again."); });
    });
    return h("section", { class: "card" }, [h("details", {}, [h("summary", { style: "cursor:pointer;font:500 1.25rem var(--font-head)", text: "Your details and allergies" }), h("div", { style: "margin-top:16px" }, form)])]);
  }

  // ---------------------------------------------------------------- page
  function render() {
    var a = S.acct, s = S.site;
    S.pickMount = null;
    if (!a.customer) {
      bar.hidden = true;
      root.replaceChildren(
        h("h1", { text: "No subscription on this email yet.", style: "font-size:1.8rem" }),
        h("p", { class: "lead", text: "You are signed in as " + a.email + ". If you ordered with a different email, sign out and use that one." }),
        h("div", { class: "btn-row" }, [
          a.is_staff ? h("a", { class: "btn", href: "admin/", text: "Open the admin area" }) : h("a", { class: "btn", href: "checkout.html", text: "Start an order" }),
          h("button", { class: "btn btn--ghost", type: "button", text: "Sign out", onclick: signOut })
        ]));
      return;
    }
    var first = (a.customer.name || "").split(" ")[0];
    root.replaceChildren.apply(root, [
      h("div", {}, [h("span", { class: "eyebrow", text: "Your account" }), h("h1", { text: "Hello, " + first + ".", style: "font-size:2rem;margin:0" })]),
      nextDelivery(), credit(), subscription(), past(), payments(), details(),
      h("section", { class: "card stack" }, [
        h("h2", { text: "Help", style: "font-size:1.25rem;margin:0" }),
        h("p", {}, [h("a", { href: "guides.html", text: "Reheat, storage and first-week guides" })]),
        s.brand.support_email ? h("p", {}, ["Questions or a problem with a meal: ", h("a", { href: "mailto:" + s.brand.support_email, text: s.brand.support_email })]) : null,
        a.is_staff ? h("p", {}, [h("a", { href: "admin/", text: "Open the admin area" })]) : null,
        h("div", {}, [h("button", { class: "btn btn--ghost btn--small", type: "button", text: "Sign out", onclick: signOut })])
      ])
    ].filter(Boolean));
    mountPicker();
    clearInterval(S.tick);
    S.tick = setInterval(function () {
      document.querySelectorAll(".countdown[data-until]").forEach(function (el) {
        var until = el.getAttribute("data-until");
        if (new Date(until) <= F.now()) { clearInterval(S.tick); load(true); } else el.textContent = F.countdown(until);
      });
    }, 30000);
  }
  function load(quiet) {
    if (!quiet) msg(null);
    return Promise.all([F.site(), F.rpc("my_account")]).then(function (r) {
      S.site = r[0]; S.acct = r[1]; F.clock(S.acct.now);
      if (!S.acct.signed_in) { signIn(); return; }
      render();
    }).catch(function (e) { bar.hidden = true; F.fail(root, e); });
  }
  if (!F.configured) {
    bar.hidden = true;
    root.replaceChildren(h("h1", { text: "Accounts open with ordering.", style: "font-size:1.8rem" }),
      h("p", { class: "lead", text: "Once you order, this is where you pick your meals and track your deliveries." }),
      h("div", { class: "btn-row" }, [h("a", { class: "btn", href: "index.html", text: "See the offer" })]));
    return;
  }
  F.sb.auth.getSession().then(function (r) { if (r.data && r.data.session) load(); else signIn(); }).catch(function () { signIn(); });
});
