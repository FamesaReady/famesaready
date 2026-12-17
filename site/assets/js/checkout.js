/* Checkout: 3 steps, nothing more. 1 Pick meals, 2 Address and delivery day, 3 Pay.
   Totals shown here are the ones the server computed. The browser never sets a price. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h;
  var S = { step: 1, site: null, ctx: null, plan: null, founding: false, picker: null, picks: {}, form: {}, checkout: null };
  var stepEl = F.$("#step"), bar = F.$("#pick-bar");

  function msg(text, extra) {
    F.set("#msg", text ? h("div", { class: "form-msg", style: "margin-bottom:16px" }, [h("span", { text: text })].concat(extra ? [" ", extra] : [])) : null);
    if (text) F.$("#msg").scrollIntoView({ block: "center" });
  }
  function progress(n) {
    S.step = n;
    F.$("#progress").querySelectorAll("li").forEach(function (li) {
      var s = +li.getAttribute("data-step");
      li.classList.toggle("is-done", s < n);
      if (s === n) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });
    bar.hidden = n !== 1;
    window.scrollTo(0, 0);
  }
  function plan(slug) { return S.site.plans.filter(function (p) { return p.slug === slug; })[0]; }
  function waitlistLink(reason, text) { return h("a", { href: "waitlist.html?reason=" + reason + (S.plan ? "&plan=" + S.plan.slug : ""), text: text || "Join the waitlist" }); }
  function foundingOpen() { return S.site.founding.status.open; }

  // ---------------------------------------------------------------- step 1
  function step1() {
    progress(1);
    var s = S.site, f = s.founding, fp = s.plans.filter(function (p) { return p.founding; })[0];
    var options = [];
    if (foundingOpen()) options.push({ key: fp.slug + "|1", plan: fp, founding: true, title: f.name + ": " + fp.name,
      detail: fp.meals_per_week + " meals a week for " + f.commitment_weeks + " weeks, paid upfront. Free delivery for the first month.",
      amount: F.money(f.upfront_cents) });
    s.plans.forEach(function (p) {
      options.push({ key: p.slug + "|0", plan: p, founding: false, title: p.name,
        detail: p.meals_per_week + " meals a week at " + F.money(p.price_per_meal_cents) + " a meal. " + (p.delivery_fee_cents ? F.money(p.week_cents) + " plus " + F.money(p.delivery_fee_cents) + " delivery." : "Free delivery."),
        amount: F.money(p.week_total_cents) + " a week" });
    });
    if (!S.plan) {
      var want = F.param("plan"), wantF = F.param("founding") === "1" && foundingOpen();
      var pick = options.filter(function (o) { return want && o.plan.slug === want && o.founding === wantF; })[0] || options[0];
      S.plan = pick.plan; S.founding = pick.founding;
    } else if (S.founding && !foundingOpen()) S.founding = false;

    var pickMount = h("div", { id: "picker" });
    var menu = S.ctx.menu;
    stepEl.replaceChildren(
      h("h1", { text: "Pick your plan", style: "font-size:1.8rem" }),
      h("fieldset", { class: "stack" }, [h("legend", { class: "small muted", text: "All plans are weekly. All prices in Canadian dollars." })].concat(options.map(function (o) {
        return h("label", { class: "choice" }, [
          h("input", { type: "radio", name: "plan", value: o.key, checked: o.plan.slug === S.plan.slug && o.founding === S.founding,
            onchange: function () { S.plan = o.plan; S.founding = o.founding; drawPicker(); } }),
          h("span", {}, [h("b", { text: o.title }), h("span", { class: "small muted", text: o.detail })]),
          h("span", { class: "amount", text: o.amount })
        ]);
      }))),
      h("h2", { id: "pick-title", style: "margin-top:28px;font-size:1.4rem" }),
      pickMount
    );

    function drawPicker() {
      var meals = S.plan.meals_per_week;
      if (!menu) {
        S.picker = null;
        F.set("#pick-title", "Your meals");
        F.set(pickMount, h("div", { class: "callout callout--cream" }, [
          h("p", {}, S.ctx.menu_announced
            ? ["You pick your " + meals + " meals in the order window before your first delivery. We email you when it opens. ", h("a", { href: "menu.html", target: "_blank", rel: "noopener", text: "See the " + F.monthName(S.ctx.first_delivery_date) + " menu" })]
            : "The " + F.monthName(S.ctx.first_delivery_date) + " menu is being set. You pick your " + meals + " meals in the order window before your first delivery. We email you when it opens.")
        ]));
        F.set("#pick-count", [S.plan.name, h("small", { text: meals + " meals a week" })]);
        F.$("#pick-next").disabled = false;
        return;
      }
      F.set("#pick-title", "Pick " + meals + " meals");
      var keep = {}, used = 0;   // keep earlier picks that still fit the new plan size
      Object.keys(S.picks).forEach(function (k) { var q = Math.min(S.picks[k], meals - used); if (q > 0) { keep[k] = q; used += q; } });
      S.picker = F.picker(pickMount, menu, meals, keep, { maxPerDish: S.ctx.max_per_dish, myAllergens: S.form.allergen_flags, onChange: function (picks, total) {
        S.picks = picks;
        F.set("#pick-count", [total + " of " + meals + " picked", h("small", { text: total === meals ? "Ready to continue" : (meals - total) + " to go. Repeats are fine." })]);
        F.$("#pick-next").disabled = total !== meals;
      } });
    }
    drawPicker();
  }
  F.$("#pick-next").addEventListener("click", function () { msg(null); step2(); });

  // ---------------------------------------------------------------- step 2
  function field(id, label, type, value, attrs, hint) {
    return h("div", { class: "field" }, [
      h("label", { for: id, text: label }),
      type === "textarea" ? h("textarea", Object.assign({ id: id }, attrs || {}), value || "") : h("input", Object.assign({ id: id, type: type, value: value || "" }, attrs || {})),
      hint ? h("span", { class: "hint", text: hint }) : null
    ]);
  }
  function step2() {
    progress(2);
    var v = S.form, s = S.site;
    var areaNote = h("div", { id: "area-note" });
    var allergyNote = h("div", { id: "allergy-note" });
    var form = h("form", { class: "form", novalidate: true }, [
      h("h1", { text: "Address and delivery day", style: "font-size:1.8rem;margin-bottom:0" }),
      h("div", { class: "callout" }, [
        h("p", {}, [h("b", { text: "First delivery: " }), F.longDate(S.ctx.first_delivery_date) + "."]),
        h("p", { class: "small", text: "Deliveries are every " + F.weekday(S.ctx.first_delivery_date) + ". " + F.AREA_TEXT })
      ]),
      field("co-name", "Full name", "text", v.name, { autocomplete: "name", required: true }),
      h("div", { class: "row2" }, [
        field("co-email", "Email", "email", v.email, { autocomplete: "email", required: true, inputmode: "email" }),
        field("co-phone", "Phone", "tel", v.phone, { autocomplete: "tel", required: true, inputmode: "tel" })
      ]),
      field("co-line1", "Street address", "text", v.address_line1, { autocomplete: "address-line1", required: true }),
      h("div", { class: "row2" }, [
        field("co-unit", "Unit or suite (optional)", "text", v.unit, { autocomplete: "address-line2" }),
        field("co-postal", "Postal code", "text", v.postal_code, { autocomplete: "postal-code", required: true, maxlength: 7, autocapitalize: "characters" }, "Winnipeg, MB")
      ]),
      areaNote,
      field("co-notes", "Delivery notes (optional)", "textarea", v.delivery_notes, { maxlength: 500 }, "Buzzer code, side door, where to leave the box."),
      h("fieldset", { class: "field" }, [
        h("legend", { text: "Allergies (optional)" }),
        h("div", { class: "checks" }, s.allergens.map(function (a) {
          return h("label", {}, [h("input", { type: "checkbox", name: "allergen", value: a.key, checked: (v.allergen_flags || []).indexOf(a.key) >= 0, onchange: allergyCheck }), a.label]);
        })),
        h("span", { class: "hint", text: "Saved to your account. We flag any dish you pick that contains them." })
      ]),
      allergyNote,
      field("co-allergy-notes", "Anything else about allergies (optional)", "text", v.allergen_notes, { maxlength: 300 }),
      h("div", { class: "btn-row" }, [
        h("button", { class: "btn btn--ghost", type: "button", text: "Back", onclick: function () { read(); msg(null); step1(); } }),
        h("button", { class: "btn", type: "submit", id: "co-submit", text: "Continue to payment" })
      ])
    ]);
    stepEl.replaceChildren(form);

    function flags() { return [].slice.call(form.querySelectorAll("input[name=allergen]:checked")).map(function (i) { return i.value; }); }
    function read() {
      S.form = { name: F.$("#co-name").value.trim(), email: F.$("#co-email").value.trim(), phone: F.$("#co-phone").value.trim(),
        address_line1: F.$("#co-line1").value.trim(), unit: F.$("#co-unit").value.trim(), city: "Winnipeg",
        postal_code: F.$("#co-postal").value.trim(), delivery_notes: F.$("#co-notes").value.trim(), nearby_answer: nearAnswer, nearby_town: nearTown,
        allergen_flags: flags(), allergen_notes: F.$("#co-allergy-notes").value.trim() };
    }
    // Saved-allergy check against the meals just picked.
    function allergyCheck() {
      var mine = flags(), hits = [];
      if (S.ctx.menu) S.ctx.menu.dishes.forEach(function (d) {
        if (S.picks[d.id] && (d.allergens || []).some(function (a) { return mine.indexOf(a) >= 0; })) hits.push(d.name);
      });
      F.set(allergyNote, hits.length ? h("div", { class: "callout callout--warn" }, [
        h("p", {}, ["You picked " + hits.join(", ") + ", which contains an allergen you selected. ",
          h("button", { type: "button", class: "link-btn", text: "Change my picks", onclick: function () { read(); step1(); } })])
      ]) : null);
    }
    // Validate the delivery area at entry, by postal code only. Out-of-area is turned away politely here, never at payment.
    // Winnipeg codes are accepted. Nearby codes ask the customer to confirm the address is within 5 km outside the Perimeter.
    // The notice is only redrawn when its state changes, so a tap on its link is never lost to a redraw.
    var areaState = "", nearAnswer = v.nearby_answer || "", nearTown = v.nearby_town || "";
    function outNotice() {
      return h("div", { class: "callout callout--warn" }, [h("p", {}, ["Thank you for your interest. " + F.AREA_TEXT + " ", waitlistLink("out_of_area", "Join the waitlist for your area")])]);
    }
    function nearbyQuestion() {
      var follow = h("div", {});
      function draw() {
        F.set(follow, nearAnswer === "no" ? outNotice() : nearAnswer === "yes" ? h("div", { class: "field" }, [
          h("label", { for: "co-town", text: "Town or municipality" }),
          h("input", { id: "co-town", type: "text", value: nearTown, maxlength: 80, autocomplete: "address-level2", oninput: function (e) { nearTown = e.target.value; if (nearTown.trim().length >= 2) F.fieldError(e.target, ""); } }),
          h("span", { class: "hint", text: "For example West St. Paul or Headingley. We check every address before the first delivery." })
        ]) : null);
      }
      function radio(val, label) {
        return h("label", {}, [h("input", { type: "radio", name: "co-nearby", value: val, checked: nearAnswer === val, onchange: function () { nearAnswer = val; draw(); } }), label]);
      }
      draw();
      return h("div", { class: "callout", id: "co-nearby" }, [
        h("fieldset", { class: "field" }, [
          h("legend", { text: "This postal code is outside Winnipeg. Is the address within 5 km outside the Perimeter Highway?" }),
          h("div", { class: "checks" }, [radio("yes", "Yes, within 5 km"), radio("no", "No, farther than 5 km")])
        ]),
        follow
      ]);
    }
    function areaCheck() {
      var p = F.$("#co-postal"), val = p.value.trim();
      var state = !val ? "" : !F.postalOk(val) ? "bad" : F.inArea(val, s) ? "ok" : F.nearArea(val, s) ? "near" : "out";
      if (state === "bad") F.fieldError(p, "Please enter a postal code like R3C 1A1."); else if (state) F.fieldError(p, "");
      if (state !== areaState) {
        areaState = state;
        F.set(areaNote, state === "out" ? outNotice() : state === "near" ? nearbyQuestion() : null);
      }
      return state === "" || state === "ok" || (state === "near" && nearAnswer === "yes");
    }
    // A nearby address is recorded in the delivery notes so staff can check the distance.
    function withNearby(notes) {
      if (areaState !== "near" || nearAnswer !== "yes") return notes;
      var tag = "[" + F.NEARBY_NOTE + (nearTown.trim() ? ": " + nearTown.trim() : "") + "]";
      return (tag + (notes ? " " + notes : "")).slice(0, 500);
    }
    F.$("#co-postal").addEventListener("blur", areaCheck);
    allergyCheck();

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      read();
      var ok = true, first = null;
      function chk(id, bad, text) { var el = F.$(id); if (!F.fieldError(el, bad ? text : "")) { ok = false; first = first || el; } }
      chk("#co-name", S.form.name.length < 2, "Please enter your full name.");
      chk("#co-email", !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(S.form.email), "Please enter a valid email address.");
      chk("#co-phone", S.form.phone.replace(/\D/g, "").length < 10, "Please enter a phone number with area code.");
      chk("#co-line1", S.form.address_line1.length < 3, "Please enter your street address.");
      chk("#co-postal", !F.postalOk(S.form.postal_code), "Please enter a postal code like R3C 1A1.");
      if (!ok) { first.focus(); return; }
      if (!areaCheck()) {
        if (areaState === "near" && !nearAnswer) F.$("#co-nearby input").focus(); else F.$("#co-postal").focus();
        return;
      }
      if (areaState === "near" && nearTown.trim().length < 2) { F.fieldError(F.$("#co-town"), "Please enter the town or municipality."); F.$("#co-town").focus(); return; }
      var btn = F.$("#co-submit"); btn.disabled = true; btn.textContent = "One moment";
      var payload = Object.assign({}, S.form, { delivery_notes: withNearby(S.form.delivery_notes), plan: S.plan.slug, founding: S.founding, picks: S.picker ? S.picker.get() : [] });
      delete payload.nearby_answer; delete payload.nearby_town;
      F.rpc("create_checkout", { p: payload }).then(function (r) {
        btn.disabled = false; btn.textContent = "Continue to payment";
        if (r.ok) { S.checkout = r.checkout; remember(r.checkout.token); msg(null); step3(); return; }
        handleError(r);
      }).catch(function (e) { btn.disabled = false; btn.textContent = "Continue to payment"; msg("We could not save your order. Please try again."); if (window.console) console.error(e); });
    });
  }

  function handleError(r) {
    var f = S.site.founding;
    switch (r.error) {
      case "out_of_area": msg(F.AREA_TEXT, waitlistLink("out_of_area", "Join the waitlist for your area")); break;
      case "founding_full": case "founding_closed":
        F.site(true).then(function (s) { S.site = s; S.founding = false; step1();
          msg(f.name + " has just closed. You can continue with a regular weekly plan, or", waitlistLink("founding_full", "join the waitlist")); });
        break;
      case "spots_held": msg("The last spots are being checked out right now. Try again in a few minutes, or", waitlistLink("founding_full", "join the waitlist")); break;
      case "capacity_full": msg("All spots are taken.", waitlistLink("founding_full")); break;
      case "already_customer": msg("This email already has a FAMESA Ready subscription.", h("a", { href: "account.html", text: "Sign in to your account" })); break;
      case "household_exists": msg(f.name + " is one per household, and this address already has a membership. You can choose a regular weekly plan instead."); break;
      case "founding_plan_only": S.founding = false; step1(); msg(f.name + " applies to one plan only. Please choose again."); break;
      case "dish_sold_out": refreshMenu().then(function () { step1(); msg((r.dish || "One dish") + " has just sold out for this week. Please adjust your picks."); }); break;
      case "wrong_count": case "invalid_picks": case "too_many_of_one": refreshMenu().then(function () { step1(); msg("Please check your meal picks and continue again."); }); break;
      case "rate_limited": msg("Too many tries. Please wait a few minutes and try again."); break;
      case "checkout_closed": msg("Ordering is not open yet.", waitlistLink("checkout_not_open", "Tell me when it opens")); break;
      default: msg("Please check your details and try again.");
    }
  }
  function refreshMenu() { return F.rpc("get_checkout_context").then(function (c) { S.ctx = c; }); }
  function remember(token) { try { history.replaceState(null, "", "checkout.html?token=" + token); } catch (e) {} }

  // ---------------------------------------------------------------- step 3
  function summaryTable(c, paid) {
    var rows = [];
    var planLine = c.is_founding ? S.site.founding.name + ": " + c.plan.name + ", " + c.weeks + " weeks" : c.plan.name + ", first week";
    rows.push([planLine + " (" + c.plan.meals_per_week + " meals a week)", F.money(c.subtotal_cents)]);
    rows.push(["Delivery", c.delivery_fee_cents ? F.money(c.delivery_fee_cents) : (c.is_founding ? "Free for your first month" : "Free delivery")]);
    return h("table", { class: "summary" }, [h("tbody", {}, rows.map(function (r) { return h("tr", {}, [h("td", { text: r[0] }), h("td", { text: r[1] })]); })
      .concat([h("tr", { class: "total" }, [h("td", { text: paid ? "Total paid" : "Total today" }), h("td", { text: F.money(c.total_cents) + " CAD" })])]))]);
  }
  function details(c) {
    var a = c.address;
    return h("dl", { class: "kv" }, [
      h("dt", { text: "First delivery" }), h("dd", { text: F.longDate(c.first_delivery_date) }),
      h("dt", { text: "Deliver to" }), h("dd", { text: (a.unit ? a.unit + "-" : "") + a.line1 + ", " + a.city + " " + a.postal_code }),
      h("dt", { text: "Meals" }), h("dd", {}, c.picks_later ? "You pick in the order window before your first delivery."
        : h("span", { text: c.picks.map(function (p) { return p.quantity + " x " + p.name; }).join(", ") }))
    ]);
  }
  function step3() {
    progress(3);
    var c = S.checkout, s = S.site, f = s.founding, manual = c.gateway === "manual";
    var next = ["You get a confirmation by email right away.", "Your three guides arrive by email within 24 hours."];
    if (c.is_founding) next.push(F.money(c.total_cents) + " covers your first " + c.weeks + " weeks. After your first month the regular weekly total is " + F.money(c.plan.week_total_cents) + " (" + F.money(c.plan.week_cents) + " plus " + F.money(s.delivery.fee_cents) + " delivery).");
    else next.push(F.money(c.total_cents) + " covers your first week. " + c.plan.name + " is a weekly subscription.");
    var sch = s.schedule;
    next.push("Each week you pick your meals " + F.weekday(c.first_delivery_date, -sch.open_days_before) + " to " + F.weekday(c.first_delivery_date, -sch.close_days_before) + " for the following " + F.weekday(c.first_delivery_date) + ".");
    var payBtn = h("button", { class: "btn btn--block", type: "button", id: "pay", text: manual ? "Place my order: " + F.money(c.total_cents) : "Pay " + F.money(c.total_cents) });
    stepEl.replaceChildren(
      h("h1", { text: "Review and pay", style: "font-size:1.8rem" }),
      h("div", { class: "card stack" }, [summaryTable(c, false), details(c)]),
      h("div", { class: "card", style: "margin-top:16px" }, [h("h2", { text: "What happens next", style: "font-size:1.15rem" }), h("ul", { style: "margin:0;padding-left:1.2em" }, next.map(function (t) { return h("li", { text: t }); }))]),
      h("div", { class: "callout", style: "margin-top:16px" }, [h("h2", { text: s.guarantee.title }), h("p", { text: F.fill(s.guarantee.text, s) })]),
      h("p", { class: "small muted", style: "margin-top:16px", text: "Your spot is held until " + F.whenEnd(c.hold_expires_at) + ". It is yours once payment is confirmed." }),
      h("div", { style: "margin-top:12px" }, payBtn),
      h("p", { class: "small center", style: "margin-top:12px" }, h("button", { class: "link-btn", type: "button", text: "Change my details", onclick: function () { prefill(c); step2(); } }))
    );
    payBtn.addEventListener("click", function () {
      payBtn.disabled = true; payBtn.textContent = "One moment";
      F.sb.functions.invoke("payments", { body: { token: c.token } }).then(function (res) {
        if (res.error || !res.data) throw res.error || new Error("no response");
        if (res.data.mode === "redirect" && /^https?:\/\//.test(res.data.url)) { location.href = res.data.url; return; }
        if (res.data.mode === "manual") { pending(res.data.instructions); return; }
        throw new Error("unexpected payment response");
      }).catch(function (e) {
        if (window.console) console.error(e);
        F.rpc("get_checkout", { p_token: c.token }).then(function (r) {
          if (r.ok && r.checkout.status !== "open") { expired(); return; }
          payBtn.disabled = false; payBtn.textContent = manual ? "Place my order: " + F.money(c.total_cents) : "Pay " + F.money(c.total_cents);
          msg("We could not start the payment. Nothing was charged. Please try again.");
        });
      });
    });
  }
  function prefill(c) {
    if (S.form.name) return;
    S.form = { name: c.name, email: c.email, address_line1: c.address.line1, unit: c.address.unit || "", postal_code: c.address.postal_code };
  }

  // Manual payment: the order is saved, the spot is held, and it counts once payment is received.
  function pending(instructions) {
    progress(3);
    var c = S.checkout;
    stepEl.replaceChildren(
      h("h1", { text: "Order received. Payment pending.", style: "font-size:1.8rem", tabindex: "-1" }),
      h("div", { class: "callout callout--cream" }, [
        h("p", { text: "Your spot is held until " + F.whenEnd(c.hold_expires_at) + ". It is confirmed when your payment of " + F.money(c.total_cents) + " is received." }),
        instructions ? h("p", { text: instructions }) : h("p", { text: "We will email " + c.email + " with how to pay." })
      ]),
      h("div", { class: "card stack", style: "margin-top:16px" }, [summaryTable(c, false), details(c)])
    );
    stepEl.firstChild.focus();
  }

  function confirmation(c) {
    progress(4);
    F.$("#progress").hidden = true;
    var f = S.site.founding;
    stepEl.replaceChildren(
      h("span", { class: "eyebrow", text: "Payment confirmed" }),
      h("h1", { text: c.is_founding ? "You are in. " + f.name + " member #" + c.founding_number + "." : "You are in.", style: "font-size:2rem", tabindex: "-1" }),
      h("p", { class: "lead", text: "Thank you, " + (c.name || "").split(" ")[0] + ". A confirmation is on its way to " + c.email + "." }),
      h("div", { class: "card stack", style: "margin-top:16px" }, [summaryTable(c, true), details(c)]),
      h("div", { class: "card", style: "margin-top:16px" }, [h("h2", { text: "What happens next", style: "font-size:1.15rem" }), h("ul", { style: "margin:0;padding-left:1.2em" }, [
        h("li", { text: "Your three guides arrive by email within 24 hours." }),
        h("li", { text: c.picks_later ? "We email you when the order window opens so you can pick your meals." : "You can change your picks in your account until the order window closes." }),
        c.is_founding ? h("li", { text: "Your " + F.money(f.credit_cents) + " private dining credit unlocks after " + f.credit_unlock_weeks + " paid weeks. Track it in your account." }) : null
      ])]),
      h("div", { class: "btn-row" }, [h("a", { class: "btn", href: "account.html", text: "Go to my account" })]),
      h("p", { class: "small muted", style: "margin-top:10px", text: "Sign in with " + c.email + ". We email you a one-time code. No password." })
    );
    stepEl.querySelector("h1").focus();
  }
  function expired() {
    progress(1); bar.hidden = true;
    stepEl.replaceChildren(h("h1", { text: "This checkout has timed out.", style: "font-size:1.8rem" }),
      h("p", { text: "Nothing was charged. Your spot was released." }),
      h("div", { class: "btn-row" }, [h("a", { class: "btn", href: "checkout.html", text: "Start again" })]));
  }
  // After returning from the payment page, wait for the gateway's confirmation to land.
  function awaitPaid(token, tries) {
    F.rpc("get_checkout", { p_token: token }).then(function (r) {
      if (r.ok && r.checkout.status === "paid") { confirmation(r.checkout); return; }
      if (r.ok && r.checkout.status === "overflow") {
        progress(3); F.$("#progress").hidden = true;
        stepEl.replaceChildren(h("h1", { text: "We could not give you a spot.", style: "font-size:1.8rem" }),
          h("p", { text: "Your payment arrived after the last spot was taken. It will be refunded in full. We are sorry." }),
          h("div", { class: "btn-row" }, [waitlistLink("founding_full")]));
        return;
      }
      if (tries <= 0) {
        stepEl.replaceChildren(h("h1", { text: "Confirming your payment.", style: "font-size:1.8rem" }),
          h("p", { text: "This is taking longer than usual. You will get an email as soon as it is confirmed. You do not need to pay again." }));
        return;
      }
      stepEl.replaceChildren(h("h1", { text: "Confirming your payment.", style: "font-size:1.8rem" }), h("p", { class: "muted", text: "One moment." }));
      setTimeout(function () { awaitPaid(token, tries - 1); }, 2000);
    }).catch(function (e) { F.fail(stepEl, e); });
  }

  // ---------------------------------------------------------------- start
  if (!F.configured) {   // no back end connected yet: nothing can be ordered
    bar.hidden = true; F.$("#progress").hidden = true;
    stepEl.replaceChildren(h("h1", { text: "Ordering opens shortly.", style: "font-size:1.8rem" }),
      h("p", { class: "lead", text: "Ask to be told first." }),
      h("div", { class: "btn-row" }, [h("a", { class: "btn", href: "waitlist.html?reason=checkout_not_open", text: "Tell me when it opens" })]));
    return;
  }
  Promise.all([F.site(), F.rpc("get_checkout_context")]).then(function (r) {
    S.site = r[0]; S.ctx = r[1];
    var token = F.param("token");
    if (token && /^[0-9a-f-]{36}$/i.test(token)) {
      return F.rpc("get_checkout", { p_token: token }).then(function (g) {
        if (!g.ok) return start();
        S.checkout = g.checkout;
        if (g.checkout.status === "paid") return confirmation(g.checkout);
        if (F.param("paid") === "1") return awaitPaid(token, 15);
        if (g.checkout.status === "open") { S.plan = plan(g.checkout.plan.slug); S.founding = g.checkout.is_founding; return step3(); }
        return expired();
      });
    }
    start();
  }).catch(function (e) { bar.hidden = true; F.fail(stepEl, e); });

  function start() {
    var s = S.site;
    if (!s.checkout_open) {
      F.$("#progress").hidden = true;
      stepEl.replaceChildren(h("h1", { text: "Ordering opens shortly.", style: "font-size:1.8rem" }),
        h("p", { class: "lead", text: "Leave your details and we will email you as soon as ordering opens." }),
        h("div", { class: "btn-row" }, [h("a", { class: "btn", href: "waitlist.html?reason=checkout_not_open", text: "Tell me when it opens" })]));
      return;
    }
    if (!s.capacity_open) {
      F.$("#progress").hidden = true;
      stepEl.replaceChildren(h("h1", { text: "All spots are taken.", style: "font-size:1.8rem" }),
        h("p", { class: "lead", text: "We cook for a small number of Winnipeg homes each week. Join the waitlist and we will email you when a spot opens." }),
        h("div", { class: "btn-row" }, [h("a", { class: "btn", href: "waitlist.html?reason=founding_full", text: "Join the waitlist" })]));
      return;
    }
    step1();
  }
});
