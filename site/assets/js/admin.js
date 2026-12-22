/* FAMESA Ready: staff admin.
   Every action calls a database function that checks the caller is staff.
   All text from the database is inserted as text, never as HTML. */
(function () {
  "use strict";
  const F = window.FAMESA, h = F.h;
  const main = document.getElementById("admin-main");
  const navEl = document.getElementById("admin-nav");
  const statusEl = document.getElementById("admin-status");
  const signOutBtn = document.getElementById("admin-signout");
  const labelSheet = document.getElementById("label-sheet");
  const state = { date: null, menuMonth: null, settings: null, search: "" };
  let uid = 0;

  // ---------------------------------------------------------------- small helpers
  const ERR = {
    confirm_mismatch: "The email you typed does not match this customer. Nothing was deleted.",
    not_authorized: "Sign in with a staff email to do this.",
    not_found: "That record was not found. Refresh and try again.",
    exists: "A menu for that month already exists.",
    already_published: "This menu is already published. Unpublish it first.",
    incomplete: "Some slots are incomplete. See the list below.",
    wrong_count: "The quantities do not add up to the meals in this plan.",
    dish_sold_out: "One of those dishes is closed or over its portion cap.",
    too_many_of_one: "That is more of one dish than the per-dish limit allows.",
    invalid_picks: "Those picks are not valid for this menu.",
    invalid_eat_first: "Choose an eat-first option from the list.",
    already_ordered: "Customers have already ordered this month's Champion dish, so it cannot be replaced.",
    not_redeemable: "This credit is not unlocked, or it has expired.",
    unknown_setting: "That setting does not exist.",
    wrong_shape: "That setting has the wrong format.",
    invalid: "Check the numbers and try again.",
    amount_mismatch: "The amount does not match the order total.",
    overflow: "No spot was left for this payment. It is now listed under payments needing a refund.",
    duplicate: "This customer already has an active subscription. The payment is listed for refund.",
    duplicate_ref: "That payment reference has already been used. Enter a different one, or leave it blank."
  };
  function errText(e) {
    if (!e) return "Something went wrong.";
    const code = e.error || e.code;
    const m = String(e.message || "");
    if (code === "42501" || /not_authorized|permission denied/i.test(m)) return ERR.not_authorized;
    if (code === "23505" && /gateway_ref/.test(m)) return "That payment reference has already been used. Enter a different one, or leave it blank.";
    if (ERR[code]) return ERR[code] + (e.dish ? " (" + e.dish + ")" : "");
    if (m === "not_configured") return "This site is not connected to its database yet.";
    return m || (code ? "Could not do that (" + code + ")." : "Something went wrong.");
  }
  let toastTimer = null;
  function toast(text, isError) {
    statusEl.replaceChildren(h("div", { class: "toast" + (isError ? " toast--error" : ""), text: text }));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => statusEl.replaceChildren(), isError ? 9000 : 4000);
  }
  // Runs an action. Returns the result, or null after showing the error.
  async function act(fn, args, okText) {
    try {
      const r = await F.rpc(fn, args);
      if (r && r.ok === false) { toast(errText(r), true); return null; }
      if (okText) toast(okText);
      return r === null || r === undefined ? {} : r;
    } catch (e) { toast(errText(e), true); return null; }
  }
  async function settings(force) {
    if (!state.settings || force) state.settings = await F.rpc("admin_get_settings");
    return state.settings;
  }
  const dollars = (c) => (c === null || c === undefined ? "" : String(c / 100));
  const cents = (v) => Math.round(parseFloat(v) * 100);
  const shortDate = (d) => new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(String(d).slice(0, 10) + "T12:00:00Z"));
  const ts = (t) => (t ? F.when(t) : "");

  function input(type, value, attrs) {
    const el = h("input", Object.assign({ type: type }, attrs || {}));
    if (value !== null && value !== undefined) el.value = value;
    return el;
  }
  function textarea(value, attrs) { const el = h("textarea", attrs || {}); el.value = value || ""; return el; }
  function select(options, value, attrs) {
    const el = h("select", attrs || {}, options.map((o) => h("option", { value: o[0], text: o[1] })));
    el.value = value === null || value === undefined ? "" : value;
    return el;
  }
  function field(label, control, hint, cls) {
    if (!control.id) control.id = "f" + (++uid);
    return h("div", { class: "field" + (cls ? " " + cls : "") }, [h("label", { for: control.id, text: label }), control, hint ? h("span", { class: "hint", text: hint }) : null]);
  }
  function tick(label, checked, attrs) {
    const box = h("input", Object.assign({ type: "checkbox" }, attrs || {}));
    box.checked = !!checked;
    const wrap = h("label", { class: "tick" }, [box, h("span", { text: label })]);
    wrap.box = box;
    return wrap;
  }
  function btn(text, onclick, cls) { return h("button", { type: "button", class: "btn btn--small " + (cls || ""), text: text, onclick: onclick }); }
  function table(head, rows, opts) {
    opts = opts || {};
    const t = h("table", { class: "plain" }, [
      h("thead", {}, h("tr", {}, head.map((c) => h("th", { class: /^#/.test(c) ? "num" : null, text: c.replace(/^#/, "") })))),
      h("tbody", {}, rows.length ? rows.map((r) => h("tr", {}, r.map((c, i) => h("td", { class: /^#/.test(head[i]) ? "num" : null }, c === null || c === undefined ? "" : c))))
        : h("tr", {}, h("td", { colspan: head.length, class: "muted", text: opts.empty || "Nothing here yet." }))),
      opts.foot ? h("tfoot", {}, h("tr", {}, opts.foot.map((c, i) => h("td", { class: /^#/.test(head[i]) ? "num" : null }, c === null ? "" : c)))) : null
    ]);
    return h("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": opts.label || "Table. Scroll sideways to see every column." }, t);
  }
  function stat(n, label, cls) { return h("div", { class: "stat " + (cls || "") }, [h("div", { class: "n", text: String(n) }), h("div", { class: "l", text: label })]); }
  function pill(text, cls) { return h("span", { class: "pill " + (cls || ""), text: text }); }

  // Out-of-town orders: checkout writes "[Out of town: Town]" at the start of the delivery notes
  // (earlier orders: "[Outside the Perimeter, ...: Town]"). These helpers read that tag so staff see a badge, not a note.
  const OOT = /^\[(?:Out of town|Outside the Perimeter[^:\]]*)(?::\s*([^\]]*))?\]\s*/;
  const outOfTown = (notes) => { const m = OOT.exec(notes || ""); return m ? { town: (m[1] || "").trim() } : null; };
  const plainNotes = (notes) => (notes || "").replace(OOT, "");
  const ootPill = (notes) => { const o = outOfTown(notes); return o ? pill("Out of town" + (o.town ? ": " + o.town : ""), "pill--warn") : null; };
  const ootText = (notes) => { const o = outOfTown(notes); return o ? (o.town || "Yes") : ""; };

  // CSV download. Values that a spreadsheet could read as a formula are neutralised.
  function csvDownload(name, head, rows) {
    const esc = (v) => {
      v = v === null || v === undefined ? "" : String(v);
      if (/^[=@]/.test(v) || (/^[+\-]/.test(v) && !/^[+\-]?[\d\s().\-]+$/.test(v))) v = "'" + v;
      return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    const text = "\ufeff" + [head].concat(rows).map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = h("a", { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // Delivery date picker shared by the production sheet and the run sheet.
  async function dateBar(onChange) {
    const d = await F.rpc("admin_delivery_dates");
    const all = Array.from(new Set((d.dates || []).concat([d.next]))).sort();
    // Default to the nearest Tuesday still to come, so the kitchen sees the week being cooked after picks lock.
    const upcoming = all.filter((x) => x >= d.today)[0] || d.next;
    if (!state.date || all.indexOf(state.date) < 0) state.date = upcoming;
    const sel = select(all.map((x) => [x, F.longDate(x) + (x === upcoming ? " (next delivery)" : "")]), state.date);
    sel.addEventListener("change", () => { state.date = sel.value; onChange(); });
    return field("Delivery Tuesday", sel);
  }

  // ---------------------------------------------------------------- dashboard
  async function viewDashboard() {
    const d = await F.rpc("admin_dashboard");
    const f = d.founding;
    const closed = { full: "Closed: all spots are paid", deadline: "Closed: the deadline has passed", disabled: "Closed: switched off in Settings" }[f.reason];
    const ret = (r) => (r.cohort ? r.retained + " of " + r.cohort + " (" + Math.round((100 * r.retained) / r.cohort) + "%)" : "-");
    return [
      h("h1", { text: "Dashboard" }),
      h("h2", { text: "Retention" }),
      h("div", { class: "stats" }, d.retention.map((r) => stat(ret(r), "Still ordering at week " + r.week, "stat--lead"))
        .concat([stat(d.active_customers, "Active customers")])),
      h("p", { class: "small muted", text: "Retention: of customers whose week N Tuesday has arrived, how many had a paid order that week." }),
      h("h2", { text: "Founding 24" }),
      h("div", { class: "stats" }, [
        f.open ? stat(f.spots_left + " of " + f.cap, "Founding spots left" + (f.spots_left < f.cap - f.paid ? ". Limited by total customer capacity." : " (cap minus paid)"), "stat--lead")
          : stat(f.paid + " of " + f.cap, "Spots filled. The offer is closed.", "stat--lead"),
        stat(f.paid, "Paid founding members"),
        stat(f.held, "In checkout now (not counted)"),
        stat(F.plainDate(f.deadline), closed || "Deadline. Offer is open.")
      ]),
      h("h2", { text: "This week: " + F.longDate(d.next_delivery_date) }),
      h("p", { class: "small", text: "Order window opens " + ts(d.window.opens_at) + " and closes " + ts(d.window.closes_at) + " (Winnipeg time)." }),
      h("div", { class: "stats" }, [
        stat(d.week.orders, "Orders"), stat(d.week.meals, "Total meals"), stat(F.money(d.week.revenue_cents), "Revenue this week"),
        stat(d.week.no_picks, "Customers with no picks", d.week.no_picks ? "stat--alert" : ""),
        stat(F.money(d.collected_cents), "Total collected"), stat(d.waitlist, "On the waitlist"),
        stat(d.open_claims, "Open guarantee claims", d.open_claims ? "stat--alert" : ""),
        stat(d.needs_refund, "Payments needing refund", d.needs_refund ? "stat--alert" : ""),
        stat(d.failed_emails, "Failed emails", d.failed_emails ? "stat--alert" : "")
      ]),
      d.low_stock.length ? h("div", { class: "callout callout--warn", style: "margin-top:16px" }, [
        h("h3", { text: "Low stock: dishes at their portion cap" }),
        h("ul", { class: "items" }, d.low_stock.map((x) => h("li", { text: x.name + ": " + x.portions + " of " + x.portion_cap + " portions. Customers can no longer pick this dish for this week." })))
      ]) : null,
      d.founding_ending.length ? h("div", { class: "callout callout--cream", style: "margin-top:16px" }, [
        h("h3", { text: "Founding members with nothing paid beyond the coming week" }),
        h("p", { class: "small", text: "Billing after week four is an open decision. Until it is made, record each weekly payment by hand under Customers." }),
        h("ul", { class: "items" }, d.founding_ending.map((x) => h("li", { text: x.name + " (" + x.email + "), paid through " + F.longDate(x.paid_through) })))
      ]) : null,
      h("h2", { text: "Launch checklist" }),
      h("div", { class: "card" }, h("ul", { class: "checklist" }, d.launch_checklist.map((c) => h("li", { class: c.done ? "done" : "", text: c.item + (c.done ? " (done)" : " (not done)") }))))
    ];
  }

  // ---------------------------------------------------------------- production sheet
  async function viewProduction() {
    const bar = await dateBar(render);
    const date = state.date;
    const [p, st] = await Promise.all([F.rpc("admin_production", { p_date: date }), settings()]);
    const allergenLabel = (k) => { const a = (st.settings.allergens || []).filter((x) => x.key === k)[0]; return a ? a.label : k; };
    const named = p.dishes.filter((d) => d.name);
    const batches = {};
    named.forEach((d) => (d.allergens || []).forEach((a) => { (batches[a] = batches[a] || []).push(d.name); }));

    const noPicks = h("div", { class: "cards" }, p.no_picks.map((o) => {
      const box = h("div", {});
      const card = h("div", { class: "card" }, [
        h("h3", { text: o.name }),
        h("p", { class: "small" }, [o.meals + " meals. ", h("a", { href: "tel:" + o.phone, text: o.phone }), " \u00b7 ", h("a", { href: "mailto:" + o.email, text: o.email })]),
        h("div", { class: "actions no-print" }, btn("Set picks for " + o.name, () => {
          const inputs = named.map((d) => ({ d: d, el: input("number", 0, { min: 0, max: o.meals, step: 1, inputmode: "numeric", "aria-label": "Quantity of " + d.name }) }));
          const count = h("p", { class: "small", text: "0 of " + o.meals + " chosen" });
          const total = () => inputs.reduce((s, i) => s + (parseInt(i.el.value, 10) || 0), 0);
          inputs.forEach((i) => i.el.addEventListener("input", () => { count.textContent = total() + " of " + o.meals + " chosen"; }));
          box.replaceChildren(h("div", { class: "qty-grid", style: "margin-top:12px" }, inputs.map((i) => h("label", {}, [h("span", { text: i.d.name + (i.d.contains ? " (Contains: " + i.d.contains + ")" : "") }), i.el]))), count,
            h("div", { class: "actions" }, btn("Save picks", async () => {
              const items = inputs.map((i) => ({ dish_id: i.d.id, quantity: parseInt(i.el.value, 10) || 0 })).filter((i) => i.quantity > 0);
              if (total() !== o.meals) { toast("Choose exactly " + o.meals + " meals.", true); return; }
              if (await act("admin_set_picks", { p_order: o.order_id, p_items: items }, "Picks saved for " + o.name + ". Logged as set by staff.")) render();
            })));
        }, "btn--ghost")),
        box
      ]);
      return card;
    }));

    const labelCount = p.pack_list.reduce((s, o) => s + o.items.reduce((x, i) => x + i.quantity, 0), 0);
    return [
      h("h1", { text: "Production sheet" }),
      h("div", { class: "toolbar no-print" }, [bar,
        btn("Print sheet", () => window.print(), "btn--ghost"),
        btn("Production CSV", () => csvDownload("production-" + date + ".csv", ["Delivery date", "Slot", "Dish", "Portions", "Portion cap", "Contains"],
          p.dishes.map((d) => [date, d.slot_label, d.name, d.portions, d.portion_cap, d.contains])), "btn--ghost"),
        btn("Pack list CSV", () => csvDownload("pack-list-" + date + ".csv", ["Delivery date", "Stop", "Customer", "Dish", "Quantity", "Customer allergies", "Allergy notes"],
          [].concat.apply([], p.pack_list.map((o, i) => o.items.map((it) => [date, o.route_position || i + 1, o.name, it.name, it.quantity, (o.allergen_flags || []).map(allergenLabel).join("; "), o.allergen_notes])))), "btn--ghost"),
        btn("Final order export (CSV)", async () => {
          const rows = await F.rpc("admin_orders", { p_date: date }).catch((e) => { toast(errText(e), true); return null; });
          if (rows) csvDownload("orders-" + date + ".csv", ["Delivery date", "Customer", "Email", "Phone", "Plan", "Meals", "Picks", "Picks source", "Subtotal", "Delivery fee", "Total", "Status", "Address", "Out of town", "Delivery notes", "Order ID"],
            rows.map((o) => [o.delivery_date, o.name, o.email, o.phone, o.plan, o.meals, o.picks, o.picks_source, dollars(o.subtotal_cents), dollars(o.delivery_fee_cents), dollars(o.total_cents), o.status, o.address, ootText(o.delivery_notes), plainNotes(o.delivery_notes), o.order_id]));
        }, "btn--ghost"),
        btn("Labels (" + labelCount + ")", () => openLabels(p, st), "")
      ]),
      h("p", { class: "banner " + (p.locked ? "banner--locked" : "banner--open"), text: (p.locked
        ? "LOCKED. This is the final cook list. Picks closed " + ts(p.closes_at)
        : "OPEN. Numbers may still change. Customers can change picks until " + ts(p.closes_at)) }),
      h("p", { text: F.longDate(date) + ": " + p.orders + " orders, " + p.meals_picked + " meals picked of " + p.meals_paid + " meals paid." }),
      h("h2", { text: "Portions per dish" }),
      table(["Slot", "Dish", "#Portions", "#Cap", "Contains"], p.dishes.map((d) => [d.slot_label, d.name || h("span", { class: "muted", text: "(empty slot)" }),
        String(d.portions), d.portion_cap === null ? "" : h("span", {}, [String(d.portion_cap), d.at_cap ? " " : null, d.at_cap ? pill("at cap", "pill--warn") : null]),
        d.name ? (d.contains || h("span", { class: "pill pill--warn", text: "not declared" })) : ""]),
        { foot: ["Total", "", p.meals_picked + " picked / " + p.meals_paid + " paid", "", ""] }),
      h("h2", { text: "Allergen batches: cook and pack these separately" }),
      Object.keys(batches).length
        ? h("div", { class: "card" }, h("ul", { class: "items" }, Object.keys(batches).sort().map((a) => h("li", {}, [h("b", { text: allergenLabel(a) + ": " }), batches[a].join(", ")]))))
        : h("p", { class: "muted", text: "No dish on this menu declares a priority allergen." }),
      p.allergen_alerts.length ? h("div", { class: "callout callout--warn", style: "margin-top:16px" }, [
        h("h3", { text: "Allergen alerts: a customer picked a dish containing an allergen they flagged" }),
        h("ul", { class: "items" }, p.allergen_alerts.map((a) => h("li", { text: a.name + " flagged " + (a.allergens || []).map(allergenLabel).join(", ") + " and picked " + a.dish + "." + (a.notes ? " Notes: " + a.notes : "") })))
      ]) : null,
      h("h2", { text: "Customers with no picks (" + p.no_picks.length + ")" }),
      p.no_picks.length ? noPicks : h("p", { class: "muted", text: "Everyone has picked." }),
      h("h2", { text: "Pack list (" + p.pack_list.length + " customers, " + labelCount + " containers)" }),
      h("div", { class: "cards cards--2" }, p.pack_list.map((o, i) => h("div", { class: "card" }, [
        h("h3", { text: (o.route_position || i + 1) + ". " + o.name + " (" + o.meals + " meals)" }),
        (o.allergen_flags || []).length ? h("p", { class: "small" }, pill("Allergies: " + o.allergen_flags.map(allergenLabel).join(", ") + (o.allergen_notes ? ". " + o.allergen_notes : ""), "pill--warn")) : null,
        o.items.length ? h("ul", { class: "items" }, o.items.map((it) => h("li", { text: it.quantity + " x " + it.name }))) : h("p", { class: "muted small", text: "No picks yet." })
      ])))
    ];
  }

  // ---------------------------------------------------------------- labels
  function closeLabels() {
    document.body.classList.remove("labels-mode");
    labelSheet.hidden = true;
    labelSheet.replaceChildren();
    const s = document.getElementById("label-page-style"); if (s) s.remove();
  }
  function openLabels(p, st) {
    const cfg = st.settings.label || {};
    const w = Number(cfg.width_mm) || 62, len = Number(cfg.length_mm) || 100;
    const origin = (st.settings.brand && st.settings.brand.site_url ? String(st.settings.brand.site_url).replace(/\/+$/, "") : location.origin);
    const dishes = {}; p.dishes.forEach((d) => { dishes[d.id] = d; });
    const used = {};
    p.pack_list.forEach((o) => o.items.forEach((i) => { used[i.dish_id] = true; }));
    const problems = [];
    Object.keys(used).forEach((id) => {
      const d = dishes[id]; if (!d) return;
      if (!d.best_before_days) problems.push(d.name + ": best-before days are not set. Set them in the menu editor.");
      if (!d.ingredients) problems.push(d.name + ": the ingredient list is empty.");
      if (!d.contains) problems.push(d.name + ": allergens are not declared.");
      if (!d.eat_first) problems.push(d.name + ": eat-first guidance is not set.");
    });
    const total = p.pack_list.reduce((s, o) => s + o.items.reduce((x, i) => x + i.quantity, 0), 0);
    if (total !== Number(p.meals_picked)) problems.push("Label count (" + total + ") does not match meals picked (" + p.meals_picked + "). Refresh the production sheet.");

    let style = document.getElementById("label-page-style");
    if (!style) { style = h("style", { id: "label-page-style" }); document.head.appendChild(style); }
    style.textContent = "@page { size: " + w + "mm " + len + "mm; margin: 0 }";
    labelSheet.style.setProperty("--label-w", w + "mm");
    labelSheet.style.setProperty("--label-h", len + "mm");

    const cook = input("date", "", { required: true });
    const list = h("div", { class: "label-list" });
    const note = h("span", { class: "small" });
    const printBtn = h("button", { type: "button", class: "btn btn--small", text: "Print " + total + " labels", disabled: true, onclick: () => window.print() });
    function draw() {
      list.replaceChildren();
      if (problems.length) { note.textContent = "Fix these before printing."; printBtn.disabled = true; return; }
      if (!cook.value) { note.textContent = "Enter the date the meals were cooked to build the labels."; printBtn.disabled = true; return; }
      let overflow = 0;
      p.pack_list.forEach((o, idx) => o.items.forEach((it) => {
        const d = dishes[it.dish_id];
        const bb = F.addDays(cook.value, d.best_before_days);
        const q = window.qrcode(0, "M");
        q.addData(origin + "/dish.html?id=" + d.id + "&made=" + cook.value + "&bb=" + bb);
        q.make();
        for (let n = 0; n < it.quantity; n++) {
          const qr = h("div", { class: "l-qr" });
          qr.innerHTML = q.createSvgTag({ cellSize: 2, margin: 0 });   // SVG from the QR library only
          const el = h("div", { class: "label" }, [
            h("div", { class: "l-cust" }, [h("span", { text: o.name }), h("span", { text: "Stop " + (o.route_position || idx + 1) })]),
            h("div", { class: "l-dish", text: d.name }),
            h("div", { class: "l-ing" }, [h("b", { text: "Ingredients: " }), d.ingredients]),
            h("div", { class: "l-contains", text: "Contains: " + d.contains }),
            h("div", { class: "l-dates" }, [h("div", {}, [h("b", { text: "Made: " }), shortDate(cook.value)]), h("div", {}, [h("b", { text: "Best before: " }), shortDate(bb)])]),
            h("div", { class: "l-eat", text: "Eat by " + F.weekday(p.delivery_date, d.eat_first.last_day - 1) }),
            h("div", { class: "l-foot" }, [qr, h("div", { class: "l-biz" }, [h("b", { text: cfg.business_name || "" }), h("br"), cfg.contact || "", h("br"), "Scan for reheating steps."])])
          ]);
          list.appendChild(el);
          // Shrink the text until everything fits on the label. Nothing required is ever cut off.
          let size = 7.5;
          while (el.scrollHeight > el.clientHeight + 1 && size > 4.5) { size -= 0.25; el.style.fontSize = size + "pt"; }
          if (el.scrollHeight > el.clientHeight + 1) { el.classList.add("label--overflow"); overflow += 1; }
        }
      }));
      if (overflow) { note.textContent = overflow + " label(s) do not fit. Increase the label length in Settings, then try again."; printBtn.disabled = true; }
      else { note.textContent = "Brother QL-800, " + w + " mm tape, " + len + " mm per label. Print at 100% scale with no margins."; printBtn.disabled = false; }
    }
    cook.addEventListener("change", draw);
    labelSheet.replaceChildren.apply(labelSheet, [
      h("div", { class: "label-toolbar" }, [
        h("span", { class: "count", id: "label-count", text: total + " labels for " + F.longDate(p.delivery_date) }),
        field("Date cooked", cook), printBtn,
        h("button", { type: "button", class: "btn btn--small btn--ghost", text: "Back to production sheet", onclick: closeLabels }), note
      ]),
      problems.length ? h("div", { class: "wrap", style: "padding-top:16px" }, h("div", { class: "callout callout--warn", role: "alert" }, [
        h("h3", { text: "Labels cannot be printed yet" }), h("ul", { class: "items" }, problems.map((x) => h("li", { text: x })))])) : null,
      list].filter(Boolean));
    labelSheet.hidden = false;
    document.body.classList.add("labels-mode");
    window.scrollTo(0, 0);
    draw();
  }

  // ---------------------------------------------------------------- run sheet
  async function viewRun() {
    const bar = await dateBar(render);
    const date = state.date;
    const r = await F.rpc("admin_run_sheet", { p_date: date });
    const drops = r.drops;
    const addr = (d) => (d.unit ? d.unit + "-" : "") + d.line1 + ", " + d.postal_code;
    const maps = (d) => { const o = outOfTown(d.notes); return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(d.line1 + ", " + (o && o.town ? o.town : "Winnipeg") + " MB " + d.postal_code); };
    const oot = drops.filter((d) => outOfTown(d.notes)).length;
    const done = drops.filter((d) => d.status === "delivered").length;
    const notOut = drops.filter((d) => d.status === "paid").length;
    async function move(i, delta) {
      const ids = drops.map((d) => d.order_id);
      const j = i + delta; if (j < 0 || j >= ids.length) return;
      const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
      if (await act("admin_set_route", { p_date: date, p_order_ids: ids }, "Route saved.")) render();
    }
    return [
      h("h1", { text: "Delivery run sheet" }),
      h("div", { class: "toolbar no-print" }, [bar,
        btn("Start run", async () => {
          if (!notOut) { toast("Every drop is already out or delivered.", true); return; }
          if (!confirm("Start the run for " + F.longDate(date) + "?\n\nThis sends the out-for-delivery notice to " + notOut + " customer(s).")) return;
          const res = await act("admin_start_run", { p_date: date });
          if (res) { toast("Run started. " + res.drops + " customers notified."); render(); }
        }),
        btn("Print", () => window.print(), "btn--ghost"),
        btn("Delivery CSV", () => csvDownload("delivery-" + date + ".csv", ["Delivery date", "Stop", "Name", "Phone", "Address", "Unit", "Postal code", "Out of town", "Delivery notes", "Meals", "Status", "Delivered at"],
          drops.map((d, i) => [date, i + 1, d.name, d.phone, d.line1, d.unit, d.postal_code, ootText(d.notes), plainNotes(d.notes), d.meals, d.status, d.delivered_at ? ts(d.delivered_at) : ""])), "btn--ghost")
      ]),
      h("p", { text: F.longDate(date) + ": " + drops.length + " drops, " + done + " delivered, " + drops.reduce((s, d) => s + d.meals, 0) + " meals." + (oot ? " " + oot + " out of town." : "") }),
      drops.length ? h("div", { class: "cards" }, drops.map((d, i) => h("div", { class: "card drop" + (d.status === "delivered" ? " is-delivered" : "") }, [
        h("div", { class: "stop", text: String(i + 1) }),
        h("div", {}, [
          h("h3", {}, [d.name + " \u00b7 " + d.meals + " meals", outOfTown(d.notes) ? " " : null, ootPill(d.notes)]),
          h("p", { class: "addr" }, [h("a", { href: maps(d), target: "_blank", rel: "noopener", text: addr(d) })]),
          h("p", {}, [h("a", { href: "tel:" + d.phone, text: d.phone })]),
          plainNotes(d.notes) ? h("p", { class: "note", text: "Notes: " + plainNotes(d.notes) }) : null,
          h("p", { class: "small muted", text: d.status === "delivered" ? "Delivered " + ts(d.delivered_at) : d.status === "out_for_delivery" ? "Out for delivery since " + ts(d.out_at) : "Not out yet" }),
          h("div", { class: "actions no-print" }, [
            d.status === "delivered"
              ? btn("Undo delivered", async () => { if (await act("admin_mark_delivered", { p_order: d.order_id, p_delivered: false }, "Marked as not delivered.")) render(); }, "btn--ghost")
              : h("button", { type: "button", class: "btn btn--check", text: "Delivered: " + d.name, onclick: async () => {
                  if (!confirm("Mark " + d.name + " as delivered? This sends their delivered notice.")) return;
                  if (await act("admin_mark_delivered", { p_order: d.order_id, p_delivered: true }, "Delivered: " + d.name)) render();
                } }),
            h("span", { class: "move" }, [
              h("button", { type: "button", "aria-label": "Move " + d.name + " up", text: "\u2191", disabled: i === 0, onclick: () => move(i, -1) }),
              h("button", { type: "button", "aria-label": "Move " + d.name + " down", text: "\u2193", disabled: i === drops.length - 1, onclick: () => move(i, 1) })
            ])
          ])
        ])
      ]))) : h("p", { class: "muted", text: "No orders for this Tuesday." })
    ];
  }

  // ---------------------------------------------------------------- customers
  function creditText(c) {
    if (!c) return "None";
    if (c.status === "locked") return "Locked: week " + c.weeks_done + " of " + c.weeks_needed;
    if (c.status === "unlocked") return "Unlocked. Expires " + F.dateOf(c.expires_at);
    if (c.status === "redeemed") return "Redeemed " + F.dateOf(c.redeemed_at);
    return "Expired";
  }
  async function viewCustomers() {
    const [list, st] = await Promise.all([F.rpc("admin_customers"), settings()]);
    const allergenLabel = (k) => { const a = (st.settings.allergens || []).filter((x) => x.key === k)[0]; return a ? a.label : k; };
    const holder = h("div", { class: "cards cards--2" });
    const count = h("p", { class: "small muted" });
    function card(c) {
      const nc = c.next_charge;
      return h("div", { class: "card", "data-customer": c.email }, [
        h("h3", {}, [c.name + " ", c.is_founding ? pill("Founding #" + c.founding_number, "pill--dark") : null, " ", c.status === "ended" ? pill("ended", "pill--warn") : null, " ", ootPill(c.delivery_notes)]),
        h("dl", { class: "kv" }, [
          h("dt", { text: "Email" }), h("dd", {}, h("a", { href: "mailto:" + c.email, text: c.email })),
          h("dt", { text: "Phone" }), h("dd", {}, h("a", { href: "tel:" + c.phone, text: c.phone })),
          h("dt", { text: "Address" }), h("dd", { text: outOfTown(c.delivery_notes) && outOfTown(c.delivery_notes).town ? (c.address || "").replace(", Winnipeg,", ", " + outOfTown(c.delivery_notes).town + ",") : c.address }),
          h("dt", { text: "Plan" }), h("dd", { text: c.plan || "" }),
          h("dt", { text: "Start date" }), h("dd", { text: c.start_date ? F.longDate(c.start_date) : "" }),
          h("dt", { text: "Weeks paid" }), h("dd", { text: c.weeks_paid + (c.paid_through ? " (paid through " + F.plainDate(c.paid_through) + ")" : "") }),
          h("dt", { text: "Total paid" }), h("dd", { text: F.money(c.total_paid_cents) }),
          h("dt", { text: "Next charge" }), h("dd", { text: nc ? F.money(nc.total_cents) + " for " + F.plainDate(nc.delivery_date) + " (" + F.money(nc.subtotal_cents) + " + " + (nc.delivery_fee_cents ? F.money(nc.delivery_fee_cents) + " delivery" : "free delivery") + ")" : "None" }),
          c.is_founding ? h("dt", { text: "Price lock" }) : null, c.is_founding ? h("dd", { text: "Until " + F.plainDate(c.price_lock_until) + ". Free delivery through " + F.plainDate(c.free_delivery_until) + "." }) : null,
          h("dt", { text: "$250 credit" }), h("dd", { text: creditText(c.credit) }),
          h("dt", { text: "Guarantee claims" }), h("dd", { text: String(c.guarantee_claims) }),
          h("dt", { text: "Allergies" }), h("dd", { text: ((c.allergen_flags || []).map(allergenLabel).join(", ") || "None flagged") + (c.allergen_notes ? ". " + c.allergen_notes : "") }),
          h("dt", { text: "Delivery notes" }), h("dd", { text: plainNotes(c.delivery_notes) })
        ]),
        h("div", { class: "actions" }, [
          c.status === "active" && nc ? btn("Record weekly payment", async () => {
            if (!confirm("Record a payment of " + F.money(nc.total_cents) + " from " + c.name + " for " + F.longDate(nc.delivery_date) + "?\n\nThis adds that Tuesday as a paid week.")) return;
            const ref = prompt("Payment reference (optional), for example the e-transfer number:", "");
            if (ref === null) return;
            if (await act("admin_add_paid_week", { p_subscription: c.subscription_id, p_ref: ref }, "Payment recorded for " + c.name + ".")) render();
          }, "btn--ghost") : null,
          c.credit && c.credit.status === "unlocked" ? btn("Mark credit redeemed", async () => {
            const noteText = prompt("Mark the $250 credit as redeemed for " + c.name + "?\n\nAdd a note (for example the private dinner date):", "");
            if (noteText === null) return;
            if (await act("admin_redeem_credit", { p_customer: c.id, p_note: noteText }, "Credit marked as redeemed.")) render();
          }, "btn--ghost") : null,
          c.status === "active" ? btn("End subscription", async () => {
            if (!confirm("End the subscription for " + c.name + "?\n\nNo further weeks can be added. Paid orders stay as they are.")) return;
            if (await act("admin_end_subscription", { p_subscription: c.subscription_id }, "Subscription ended.")) render();
          }, "btn--ghost") : null,
          // For test orders: removes the customer and everything tied to them, and frees a Founding spot.
          btn("Delete customer", async () => {
            const typed = prompt("Delete " + c.name + " and all their orders, payments and picks?\n\nUse this for test orders. It cannot be undone, and no email is sent.\n\nType their email to confirm: " + c.email, "");
            if (typed === null) return;
            if (await act("admin_delete_customer", { p_customer: c.id, p_confirm_email: typed }, "Deleted " + c.name + ".")) render();
          }, "btn--ghost btn--danger")
        ])
      ]);
    }
    function draw() {
      const q = state.search.trim().toLowerCase();
      const shown = list.filter((c) => (!state.ootOnly || outOfTown(c.delivery_notes)) && (!q || [c.name, c.email, c.phone, c.address, c.plan, c.delivery_notes].join(" ").toLowerCase().indexOf(q) >= 0));
      holder.replaceChildren.apply(holder, shown.map(card));
      const ootAll = list.filter((c) => outOfTown(c.delivery_notes)).length;
      count.textContent = shown.length + " of " + list.length + " customers" + (ootAll ? " (" + ootAll + " out of town)" : "");
    }
    const search = input("search", state.search, { class: "search", placeholder: "Name, email, phone or address" });
    search.addEventListener("input", () => { state.search = search.value; draw(); });
    const ootOnly = tick("Out of town only", !!state.ootOnly);
    ootOnly.box.addEventListener("change", (e) => { state.ootOnly = e.target.checked; draw(); });
    draw();
    return [
      h("h1", { text: "Customers" }),
      h("div", { class: "toolbar" }, [field("Search", search), ootOnly,
        btn("Customers CSV", () => csvDownload("customers.csv", ["Name", "Email", "Phone", "Address", "Plan", "Founding number", "Status", "Start date", "Weeks paid", "Paid through", "Total paid", "Next charge date", "Next charge", "Credit status", "Credit expires", "Guarantee claims", "Allergies", "Allergy notes", "Out of town", "Delivery notes"],
          list.map((c) => [c.name, c.email, c.phone, c.address, c.plan, c.founding_number, c.status, c.start_date, c.weeks_paid, c.paid_through, dollars(c.total_paid_cents),
            c.next_charge ? c.next_charge.delivery_date : "", c.next_charge ? dollars(c.next_charge.total_cents) : "", c.credit ? creditText(c.credit) : "", c.credit && c.credit.expires_at ? F.dateOf(c.credit.expires_at) : "",
            c.guarantee_claims, (c.allergen_flags || []).map(allergenLabel).join("; "), c.allergen_notes, ootText(c.delivery_notes), plainNotes(c.delivery_notes)])), "btn--ghost")]),
      count, holder
    ];
  }

  // ---------------------------------------------------------------- payments
  async function viewPayments() {
    const p = await F.rpc("admin_pending_checkouts");
    return [
      h("h1", { text: "Payments" }),
      h("h2", { text: "Checkouts awaiting payment (" + p.open.length + ")" }),
      h("p", { class: "small muted", text: "A spot counts only when payment is confirmed. Mark a checkout paid only after the money has arrived." }),
      p.open.length ? h("div", { class: "cards cards--2" }, p.open.map((c) => h("div", { class: "card" }, [
        h("h3", {}, [c.name + " ", c.is_founding ? pill("Founding 24", "pill--dark") : null, " ", ootPill(c.delivery_notes)]),
        h("dl", { class: "kv" }, [
          h("dt", { text: "Email" }), h("dd", {}, h("a", { href: "mailto:" + c.email, text: c.email })),
          h("dt", { text: "Phone" }), h("dd", {}, h("a", { href: "tel:" + c.phone, text: c.phone })),
          h("dt", { text: "Plan" }), h("dd", { text: c.plan.name + (c.is_founding ? ", " + c.weeks + " weeks upfront" : ", first week") }),
          h("dt", { text: "Total" }), h("dd", { text: F.money(c.total_cents) + (c.delivery_fee_cents ? " (includes " + F.money(c.delivery_fee_cents) + " delivery)" : " (free delivery)") }),
          h("dt", { text: "First delivery" }), h("dd", { text: F.longDate(c.first_delivery_date) }),
          h("dt", { text: "Hold expires" }), h("dd", { text: ts(c.hold_expires_at) }),
          outOfTown(c.delivery_notes) ? h("dt", { text: "Out of town" }) : null,
          outOfTown(c.delivery_notes) ? h("dd", { text: (outOfTown(c.delivery_notes).town || "Town not given") + ", " + (c.postal_code || "") + ". Outside Winnipeg: check the address before confirming." }) : null
        ]),
        h("div", { class: "actions" }, [btn("Mark paid: " + c.name, async () => {
          if (!confirm("Confirm that " + F.money(c.total_cents) + " has arrived from " + c.name + "?\n\nThis confirms their spot and sends the payment confirmation.")) return;
          const ref = prompt("Payment reference (optional):", "");
          if (ref === null) return;
          if (await act("admin_mark_paid", { p_checkout: c.id, p_ref: ref }, "Payment confirmed for " + c.name + ".")) render();
          else render();
        }), btn("Cancel checkout: " + c.name, async () => {
          if (!confirm("Cancel the checkout for " + c.name + "?\n\nUse this for test orders. Their held spot is released and no email is sent.")) return;
          if (await act("admin_cancel_checkout", { p_checkout: c.id }, "Checkout cancelled for " + c.name + ".")) render();
        }, "btn--ghost")])
      ]))) : h("p", { class: "muted", text: "No checkouts are waiting for payment." }),
      h("h2", { text: "Payments needing refund (" + p.needs_refund.length + ")" }),
      p.needs_refund.length ? h("div", { class: "cards cards--2" }, p.needs_refund.map((r) => h("div", { class: "card" }, [
        h("h3", { text: (r.name || "Unknown") + ": " + F.money(r.amount_cents) }),
        h("p", { class: "small", text: r.description || "" }),
        h("p", { class: "small muted", text: [r.email, r.gateway, r.gateway_ref, r.paid_at ? ts(r.paid_at) : null].filter(Boolean).join(" \u00b7 ") }),
        h("div", { class: "actions" }, btn("Mark refunded", async () => {
          if (!confirm("Confirm you have refunded " + F.money(r.amount_cents) + " to " + (r.name || r.email || "this customer") + "? This only records the refund. It does not send money.")) return;
          if (await act("admin_mark_refunded", { p_payment: r.id }, "Recorded as refunded.")) render();
        }, "btn--ghost"))
      ]))) : h("p", { class: "muted", text: "Nothing needs a refund." })
    ];
  }

  // ---------------------------------------------------------------- menu editor
  const prevMonth = (m) => { const d = new Date(m + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 8) + "01"; };
  const nextMonth = (m) => { const d = new Date(m + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 8) + "01"; };
  async function viewMenu() {
    const st = await settings();
    if (!state.menuMonth) { const dd = await F.rpc("admin_delivery_dates"); state.menuMonth = dd.next.slice(0, 7) + "-01"; }
    const month = state.menuMonth;
    const data = await F.rpc("admin_menu", { p_month: month });
    const months = data.months.map((m) => m.month);
    const options = (months.indexOf(month) < 0 ? [[month, F.monthName(month) + " (not created)"]] : [])
      .concat(data.months.map((m) => [m.month, F.monthName(m.month) + " (" + m.status + ")"]));
    const sel = select(options, month);
    sel.addEventListener("change", () => { state.menuMonth = sel.value; render(); });
    const newMonth = input("month", (months.length ? nextMonth(months[0]) : month).slice(0, 7));
    const carry = tick("Carry over seasonal dishes from the previous month (same quarter only)", true);
    const out = [
      h("h1", { text: "Menu editor" }),
      h("p", { class: "small muted", text: "The same 8 dishes run for the whole month: 1 Champion, 3 New Dishes, 4 Seasonal Dishes (vegan, pasta, land, sea). Slots start blank." }),
      h("div", { class: "toolbar" }, [field("Month", sel)]),
      h("details", { class: "card" }, [h("summary", { text: "Create a new month" }),
        h("div", { class: "grid-fields" }, [field("Month to create", newMonth), h("div", { class: "field" }, carry)]),
        h("div", { class: "actions" }, btn("Create 8 blank slots", async () => {
          if (!newMonth.value) { toast("Choose a month.", true); return; }
          const m = newMonth.value + "-01";
          if (await act("admin_create_menu", { p_month: m, p_carry_seasonal: carry.box.checked }, "Menu created for " + F.monthName(m) + ".")) { state.menuMonth = m; render(); }
        }))])
    ];
    const menu = data.menu;
    if (!menu) { out.push(h("p", { class: "muted", style: "margin-top:16px", text: "No menu exists for " + F.monthName(month) + " yet. Create it above." })); return out; }

    const missingBox = h("div", {});
    const champ = input("text", menu.champion_label, { maxlength: 40 });
    const slotLabel = {}; menu.dishes.forEach((d) => { slotLabel[d.slot] = d.slot_label; });
    const showMissing = (heading, missing) => missingBox.replaceChildren(h("div", { class: "callout callout--warn", role: "alert", style: "margin-top:12px" }, [
      h("h3", { text: heading }),
      h("ul", { class: "items", id: "publish-missing" }, missing.map((x) => h("li", { text: (slotLabel[x.slot] || x.slot) + " (" + x.slot.replace(/_/g, " ") + "): missing " + x.missing }))) ]));
    // Announce or publish. Shows which slots are incomplete when the database refuses.
    async function setStatus(fn, flag, okText, heading) {
      try {
        const args = { p_month: menu.month }; args[fn === "admin_announce_menu" ? "p_announce" : "p_publish"] = flag;
        const r = await F.rpc(fn, args);
        if (r && r.ok) { toast(okText); render(); return; }
        if (r && r.error === "incomplete") showMissing(heading, r.missing || []);
        toast(errText(r), true);
      } catch (e) { toast(errText(e), true); }
    }
    const mName = F.monthName(menu.month);
    const statusPill = pill(menu.status, menu.status === "published" ? "pill--ok" : menu.status === "announced" ? "pill--dark" : "pill--warn");
    statusPill.id = "menu-status";
    out.push(h("div", { class: "card", style: "margin-top:16px" }, [
      h("h2", {}, [mName + " ", statusPill]),
      h("p", { class: "small muted", text: "Announcing shows dish names and descriptions on the public menu page. Publishing opens meal picking and needs a name in every slot. A dish with no allergen declaration shows \"Allergens: not listed for this dish\" to customers." }),
      h("div", { class: "grid-fields" }, [
        field("Label for the first slot", champ, "Shown on the menu in place of \"Champion\" while no dish has earned that slot yet.")]),
      h("div", { class: "actions" }, [
        btn("Save label", async () => { if (await act("admin_set_champion_label", { p_month: menu.month, p_label: champ.value }, "Label saved.")) render(); }, "btn--ghost"),
        menu.status === "draft" ? btn("Announce menu", () => {
          if (confirm("Announce the " + mName + " menu?\n\nDish names and descriptions will show on the public menu page. Meal picking stays closed until the menu is published.")) setStatus("admin_announce_menu", true, "Menu announced.", "Not announced. Every slot needs a dish name:");
        }, "btn--ghost") : null,
        menu.status === "announced" ? btn("Withdraw announcement", () => {
          if (confirm("Withdraw the " + mName + " announcement? The dish names will no longer show on the public menu page.")) setStatus("admin_announce_menu", false, "Announcement withdrawn.", "");
        }, "btn--ghost") : null,
        menu.status === "published"
          ? btn("Unpublish menu", () => { if (confirm("Unpublish " + mName + "? Customers will not be able to pick until it is published again.")) setStatus("admin_publish_menu", false, "Menu unpublished.", ""); }, "btn--ghost")
          : btn("Publish menu", () => {
              const thin = menu.dishes.filter((d) => d.name && (!d.ingredients || !d.allergens_declared));
              if (thin.length && !confirm("Publish " + mName + "?\n\n" + thin.length + " of " + menu.dishes.length + " dishes have no ingredient list or no allergen declaration. Customers can still pick them, and will see \"Allergens: not listed for this dish\".\n\nPublish anyway?")) return;
              setStatus("admin_publish_menu", true, "Menu published.", "Not published. Every slot needs a dish name:");
            })
      ]), missingBox
    ]));

    // Champion: let last month's data pick it.
    const statsBox = h("div", {});
    out.push(h("details", { class: "card", style: "margin-top:12px" }, [
      h("summary", { text: "Carry last month's top dish into the Champion slot" }),
      h("p", { class: "small", text: "Ranked by portions ordered, then by average rating, for " + F.monthName(prevMonth(menu.month)) + ". The dish carries over unchanged." }),
      h("div", { class: "actions" }, btn("Show last month's ranking", async () => {
        const rows = await F.rpc("admin_dish_stats", { p_month: prevMonth(menu.month) }).catch((e) => { toast(errText(e), true); return null; });
        if (!rows) return;
        statsBox.replaceChildren(rows.length ? table(["#Rank", "Dish", "#Portions ordered", "#Average rating", ""], rows.map((r, i) => [String(i + 1), r.name, String(r.orders_total),
          r.rating_avg === null ? "-" : r.rating_avg + " (" + r.rating_count + ")",
          btn("Carry as Champion", async () => {
            if (!confirm("Copy \"" + r.name + "\" into the Champion slot for " + F.monthName(menu.month) + "? This replaces what is in that slot.")) return;
            if (await act("admin_carry_champion", { p_month: menu.month, p_source: r.id }, "Champion set.")) render();
          }, "btn--ghost")])) : h("p", { class: "muted", text: "No dishes with data for last month." }));
      }, "btn--ghost")), statsBox
    ]));

    out.push(h("h2", { text: "The 8 slots" }));
    menu.dishes.forEach((d) => out.push(dishForm(d, st)));
    return out;
  }
  function dishForm(d, st) {
    const f = {
      name: input("text", d.name, { maxlength: 120, autocomplete: "off" }),
      description: textarea(d.description, { maxlength: 400 }),
      ingredients: textarea(d.ingredients),
      declared: tick("Allergens declared (tick even if this dish has none)", d.allergens_declared),
      eat: select([["", "Choose"]].concat((st.settings.eat_first || []).map((e) => [e.key, e.label + ": " + e.text])), d.eat_first_key || ""),
      calories: input("number", d.calories, { min: 0, step: 1, inputmode: "numeric" }),
      protein: input("number", d.protein_g, { min: 0, step: "0.1", inputmode: "decimal" }),
      carbs: input("number", d.carbs_g, { min: 0, step: "0.1", inputmode: "decimal" }),
      fat: input("number", d.fat_g, { min: 0, step: "0.1", inputmode: "decimal" }),
      reheat: textarea(d.reheat_steps),
      bb: input("number", d.best_before_days, { min: 1, step: 1, inputmode: "numeric" }),
      cap: input("number", d.portion_cap, { min: 0, step: 1, inputmode: "numeric" }),
      closed: tick("Close this dish (customers cannot pick it)", d.closed),
      photo: input("url", d.photo_url || "", { placeholder: "https://" }),
      file: input("file", null, { accept: "image/*" })
    };
    const allergenTicks = (st.settings.allergens || []).map((a) => { const t = tick(a.label, (d.allergens || []).indexOf(a.key) >= 0); t.key = a.key; t.className = ""; return t; });
    const form = h("form", { "data-slot": d.slot }, [
      h("div", { class: "grid-fields" }, [
        field("Dish name", f.name, null, "span-all"),
        field("Short description", f.description, null, "span-all"),
        field("Full ingredient list", f.ingredients, "List ingredients in descending order by weight. This prints on the container label.", "span-all"),
        h("fieldset", { class: "field span-all" }, [h("legend", { text: "Allergens (the \"Contains:\" line)" }), h("div", { class: "checks" }, allergenTicks), h("div", { style: "margin-top:10px" }, f.declared)]),
        field("Eat-first guidance", f.eat),
        field("Best-before days after cooking", f.bb, "Needed for labels."),
        field("Portion cap per week", f.cap, "Blank means no cap."),
        h("div", { class: "field" }, f.closed)
      ]),
      h("div", { class: "grid-fields grid-fields--4" }, [field("Calories (optional)", f.calories), field("Protein g (optional)", f.protein), field("Carbs g (optional)", f.carbs), field("Fat g (optional)", f.fat)]),
      h("div", { class: "grid-fields" }, [
        field("Reheat steps", f.reheat, "Shown on the page the container's QR code opens.", "span-all"),
        field("Photo link (optional)", f.photo, "Leave blank until Anthony supplies his own photo. Must start with https://"),
        field("Or upload a photo", f.file)
      ]),
      h("div", { class: "actions" }, [h("button", { type: "submit", class: "btn btn--small", text: "Save " + d.slot_label + (d.slot.indexOf("new_") === 0 ? " " + d.slot.slice(4) : "") })])
    ]);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      let photo = f.photo.value.trim();
      if (f.file.files && f.file.files[0]) {
        try {
          const file = f.file.files[0];
          const path = d.id + "-" + Date.now() + "." + (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
          const up = await F.sb.storage.from("dish-photos").upload(path, file, { upsert: true, contentType: file.type });
          if (up.error) throw up.error;
          photo = F.sb.storage.from("dish-photos").getPublicUrl(path).data.publicUrl;
        } catch (e) { toast("The photo could not be uploaded here. Paste an https link instead. Nothing was saved.", true); return; }
      }
      if (photo && !F.safeUrl(photo)) { toast("The photo link must start with https://", true); return; }
      const ok = await act("admin_save_dish", { p: {
        id: d.id, name: f.name.value, description: f.description.value, ingredients: f.ingredients.value,
        allergens: allergenTicks.filter((t) => t.box.checked).map((t) => t.key), allergens_declared: f.declared.box.checked,
        eat_first: f.eat.value, calories: f.calories.value, protein_g: f.protein.value, carbs_g: f.carbs.value, fat_g: f.fat.value,
        reheat_steps: f.reheat.value, best_before_days: f.bb.value, portion_cap: f.cap.value, closed: f.closed.box.checked, photo_url: photo } }, "Saved.");
      if (ok) render();
    });
    const incomplete = !d.name || !d.ingredients || !d.allergens_declared || !d.eat_first_key;
    return h("details", { class: "card", style: "margin-top:12px", open: incomplete }, [
      h("summary", {}, [d.slot_label + ": " + (d.name || "(blank)") + " ", incomplete ? pill("incomplete", "pill--warn") : pill("complete", "pill--ok"),
        " ", d.closed ? pill("closed", "pill--dark") : null]),
      h("p", { class: "small muted", text: "Ordered " + d.orders_total + " portions. " + (d.rating_count ? "Average rating " + d.rating_avg + " from " + d.rating_count + " rating(s)." : "No ratings yet.") }),
      form
    ]);
  }

  // ---------------------------------------------------------------- guarantee
  async function viewGuarantee() {
    const [claims, st] = await Promise.all([F.rpc("admin_claims"), settings()]);
    const g = st.settings.guarantee || {};
    const open = claims.filter((c) => c.status === "requested");
    const past = claims.filter((c) => c.status !== "requested");
    return [
      h("h1", { text: "Guarantee claims" }),
      h("div", { class: "callout" }, [h("h3", { text: g.title || "" }), h("p", { class: "small", text: g.text || "" })]),
      h("h2", { text: "Waiting for you (" + open.length + ")" }),
      open.length ? h("div", { class: "cards cards--2" }, open.map((c) => h("div", { class: "card" }, [
        h("h3", { text: c.customer + ": " + (c.dish || "a meal") }),
        h("p", { class: "small", text: "Reported " + F.plainDate(c.claim_date) + (c.delivery_date ? " for the " + F.plainDate(c.delivery_date) + " delivery" : "") + "." }),
        c.reason ? h("p", { class: "note", text: "\u201c" + c.reason + "\u201d" }) : null,
        h("p", { class: "small" }, h("a", { href: "mailto:" + c.email, text: c.email })),
        h("div", { class: "actions" }, [
          btn("Honour replacement", async () => { if (await act("admin_resolve_claim", { p_claim: c.id, p_honour: true }, "Replacement honoured and logged. Same dish, next Tuesday.")) render(); }),
          btn("Decline", async () => { if (confirm("Decline this claim from " + c.customer + "?") && await act("admin_resolve_claim", { p_claim: c.id, p_honour: false }, "Claim declined and logged.")) render(); }, "btn--ghost")
        ])
      ]))) : h("p", { class: "muted", text: "No open claims." }),
      h("h2", { text: "History" }),
      table(["Customer", "Dish", "Reported", "Status", "Replacement", "Handled by"], past.map((c) => [c.customer, c.dish, F.plainDate(c.claim_date),
        pill(c.status, c.status === "honoured" ? "pill--ok" : "pill--warn"),
        c.replacement_date ? (c.replacement_dish || "") + " on " + F.plainDate(c.replacement_date) : "", (c.handled_by || "") + (c.handled_at ? ", " + F.dateOf(c.handled_at) : "")]), { empty: "No past claims." })
    ];
  }

  // ---------------------------------------------------------------- waitlist
  async function viewWaitlist() {
    const [all, st] = await Promise.all([F.rpc("admin_waitlist"), settings()]);
    const planName = (slug) => { const p = (st.plans || []).filter((x) => x.slug === slug)[0]; return p ? p.name : slug || ""; };
    // Double opt-in: only people who opened the link in the verification email are on the list.
    const list = all.filter((w) => w.status !== "unverified"), pending = all.filter((w) => w.status === "unverified");
    const contact = (w) => h("p", { class: "small" }, [h("a", { href: "mailto:" + w.email, text: w.email }), w.phone ? " \u00b7 " : null, w.phone ? h("a", { href: "tel:" + w.phone, text: w.phone }) : null]);
    const remove = (w) => btn("Remove", async () => { if (confirm("Remove " + w.name + " from the waitlist?") && await act("admin_remove_waitlist", { p_id: w.id }, "Removed.")) render(); }, "btn--ghost");
    return [
      h("h1", { text: "Waitlist" }),
      h("p", { class: "small muted", text: "Only people who confirmed their email address are on the waitlist. The spot-open notice goes to one person at a time. It offers no discount and no added perks." }),
      h("div", { class: "toolbar" }, btn("Waitlist CSV", () => csvDownload("waitlist.csv", ["Position", "Name", "Email", "Phone", "Plan interest", "Status", "Reason", "Joined", "Email confirmed", "Notified"],
        list.map((w) => [w.position, w.name, w.email, w.phone, planName(w.plan_interest), w.status, w.reason, F.dateOf(w.created_at), w.verified_at ? F.dateOf(w.verified_at) : "", w.notified_at ? F.dateOf(w.notified_at) : ""])), "btn--ghost")),
      list.length ? h("div", { class: "cards cards--2" }, list.map((w) => h("div", { class: "card" }, [
        h("h3", {}, [(w.position ? "#" + w.position + " " : "") + w.name + " ", pill(w.status, w.status === "waiting" ? "" : w.status === "converted" ? "pill--ok" : "pill--warn")]),
        contact(w),
        h("p", { class: "small muted", text: [w.plan_interest ? "Interested in " + planName(w.plan_interest) : null, "Joined " + F.dateOf(w.created_at), w.verified_at ? "Confirmed " + F.dateOf(w.verified_at) : null, w.notified_at ? "Notified " + F.dateOf(w.notified_at) : null].filter(Boolean).join(" \u00b7 ") }),
        w.status === "waiting" ? h("div", { class: "actions" }, [
          btn("Send spot-open notice", async () => { if (confirm("Email " + w.name + " (" + w.email + ") that a spot has opened?") && await act("admin_notify_waitlist", { p_id: w.id }, "Notice queued for " + w.name + ".")) render(); }),
          remove(w)
        ]) : null
      ]))) : h("p", { class: "muted", text: "Nobody is on the waitlist." }),
      pending.length ? h("h2", { text: "Not confirmed yet (" + pending.length + ")" }) : null,
      pending.length ? h("p", { class: "small muted", text: "These people filled in the form but have not opened the link in their email. They are not counted and cannot be sent a notice. Filling in the form again sends them a new link." }) : null,
      pending.length ? h("div", { class: "cards cards--2" }, pending.map((w) => h("div", { class: "card" }, [
        h("h3", {}, [w.name + " ", pill("not confirmed", "pill--warn")]),
        contact(w),
        h("p", { class: "small muted", text: [w.plan_interest ? "Interested in " + planName(w.plan_interest) : null, "Signed up " + F.dateOf(w.created_at), w.verify_sent_at ? "Link emailed " + F.dateOf(w.verify_sent_at) : "No link emailed"].filter(Boolean).join(" \u00b7 ") }),
        h("div", { class: "actions" }, [remove(w)])
      ]))) : null
    ];
  }

  // ---------------------------------------------------------------- settings (the one source)
  const PLACEHOLDERS = "{cap} {plan} {meals} {week_price} {per_meal} {weeks} {upfront} {lock_months} {delivery_fee} {credit} {min_guests} {expiry_months} {deadline}";
  const SECTIONS = [
    { key: "founding", title: "Founding 24 offer", fields: [
      ["enabled", "Offer switched on", "bool"], ["name", "Offer name", "text"], ["headline", "Headline", "text", "span-all"],
      ["cap", "Spots (hard cap on paid customers)", "int"], ["deadline", "Deadline (last day)", "date"],
      ["commitment_weeks", "Commitment weeks, paid upfront", "int"], ["free_delivery_weeks", "Free delivery weeks", "int"],
      ["price_lock_months", "Price lock months", "int"], ["credit_cents", "Private dining credit ($)", "money"],
      ["credit_unlock_weeks", "Credit unlocks after paid weeks", "int"], ["credit_expiry_months", "Credit expires after months", "int"],
      ["credit_min_guests", "Credit: minimum guests", "int"],
      ["terms", "Offer terms shown on the site, in checkout and in emails", "rows", [["label", "Label", "text"], ["text", "Text", "textarea"]], "Placeholders fill themselves from the prices and dates here: " + PLACEHOLDERS] ] },
    { key: "guarantee", title: "Guarantee wording", fields: [["title", "Title", "text", "span-all"], ["text", "Wording", "textarea", "span-all"]] },
    { key: "schedule", title: "Delivery day and order window", fields: [
      ["first_delivery_date", "First delivery date", "date"], ["open_days_before", "Window opens: days before delivery", "int", null, "6 = Wednesday for a Tuesday delivery."],
      ["open_time", "Window opens at (Winnipeg time)", "time"], ["close_days_before", "Window closes: days before delivery", "int", null, "4 = Friday for a Tuesday delivery."],
      ["close_time", "Window closes at (Winnipeg time)", "time"] ] },
    { key: "delivery", title: "Delivery fee and area", fields: [
      ["fee_cents", "Delivery fee ($)", "money"], ["free_over_cents", "Free delivery on orders over ($)", "money"],
      ["city", "City", "text"], ["postal_prefixes", "Postal code prefixes served", "list", null, "Separate with commas, for example R2, R3"],
      ["nearby_prefixes", "Out-of-town postal prefixes (customer gives their town; marked Out of town)", "list", null, "R covers all of Manitoba. Separate with commas."],
      ["excluded_prefixes", "Postal prefixes never served", "list", null, "Brandon is R7A, R7B, R7C. Separate with commas."] ] },
    { key: "capacity", title: "Capacity", fields: [["max_active_customers", "Most active customers at once", "int"]] },
    { key: "policies", title: "Ordering rules", fields: [
      ["default_picks", "If a customer has not picked by the Friday close", "select", null, null, [["staff_review", "Staff review: nothing is chosen for them"], ["repeat_last_week", "Repeat their last week's picks"]]],
      ["max_per_dish", "Most of one dish per order", "intnull", null, "Blank means up to the plan's meal count."],
      ["closing_reminder_hours", "Closing reminder: hours before the close", "int"] ] },
    { key: "payment", title: "Payment gateway", fields: [
      ["gateway", "Gateway", "select", null, "Checkout stays closed while this is \"Not chosen yet\".", [["not_configured", "Not chosen yet (checkout closed)"], ["manual", "Manual: staff confirm each payment"], ["square", "Square (card)"], ["stripe", "Stripe (card)"]]],
      ["hold_minutes", "Card checkout: minutes a spot is held", "int"], ["manual_hold_hours", "Manual payment: hours a spot is held", "int"],
      ["manual_instructions", "Manual payment instructions shown to the customer", "textarea", "span-all"] ] },
    { key: "brand", title: "Brand and contact", fields: [
      ["positioning", "Positioning line", "text", "span-all"], ["lines", "Supporting lines (one per line)", "lines", "span-all"],
      ["teaser", "Public launch teaser", "text"], ["instagram", "Instagram handle (without @)", "text"],
      ["support_email", "Support email", "text"], ["family_table_url", "FAMESA Family Table booking link (for the credit)", "text"],
      ["kitchen", "Commercial kitchen", "text"], ["site_url", "Website address (used in emails and QR codes)", "text"] ] },
    { key: "label", title: "Container labels", fields: [
      ["business_name", "Business name on labels", "text"], ["contact", "Contact details on labels", "text"],
      ["width_mm", "Label width (mm)", "int"], ["length_mm", "Label length (mm)", "int"] ] },
    { key: "eat_first", title: "Eat-first order", array: [["key", "Key (do not change once used)", "text"], ["label", "Label", "text"], ["text", "What to eat", "text"], ["last_day", "Last day", "int"]] },
    { key: "allergens", title: "Allergen list", array: [["key", "Key (do not change once used)", "text"], ["label", "Label", "text"]] }
  ];
  function control(type, value, options) {
    let el;
    if (type === "bool") { const t = tick("Yes", value); t.read = () => t.box.checked; return t; }
    if (type === "textarea") el = textarea(value);
    else if (type === "lines") el = textarea((value || []).join("\n"));
    else if (type === "select") el = select(options, value);
    else if (type === "money") el = input("number", dollars(value), { min: 0, step: "0.01", inputmode: "decimal" });
    else if (type === "int" || type === "intnull") el = input("number", value, { step: 1, inputmode: "numeric" });
    else if (type === "date") el = input("date", value);
    else if (type === "time") el = input("time", value, { step: 1 });
    else if (type === "list") el = input("text", (value || []).join(", "));
    else el = input("text", value);
    el.read = () => {
      const v = el.value;
      if (type === "money") { if (v === "" || isNaN(parseFloat(v))) throw new Error("Enter an amount."); return cents(v); }
      if (type === "int") { if (v === "" || isNaN(parseInt(v, 10))) throw new Error("Enter a whole number."); return parseInt(v, 10); }
      if (type === "intnull") return v === "" ? null : parseInt(v, 10);
      if (type === "lines") return v.split("\n").map((s) => s.trim()).filter(Boolean);
      if (type === "list") return v.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (type === "time") return /^\d\d:\d\d$/.test(v) ? v + ":00" : v;
      if (type === "date" && !v) throw new Error("Choose a date.");
      return type === "textarea" ? v : v.trim();
    };
    return el;
  }
  function rowsEditor(cols, value) {
    const wrap = h("div", { class: "rows" });
    const rows = [];
    function add(item) {
      const ctrls = cols.map((c) => { const el = control(c[2], item ? item[c[0]] : "", null); el.setAttribute("aria-label", c[1]); el.setAttribute("placeholder", c[1]); return el; });
      const entry = { base: item || {}, ctrls: ctrls };
      const row = h("div", { class: "row row--" + cols.length }, ctrls.concat([h("button", { type: "button", class: "link-btn", text: "Remove", onclick: () => { rows.splice(rows.indexOf(entry), 1); row.remove(); } })]));
      rows.push(entry); wrap.appendChild(row);
    }
    (value || []).forEach(add);
    const box = h("div", {}, [wrap, h("div", { class: "actions" }, btn("Add a row", () => add(null), "btn--ghost"))]);
    box.read = () => rows.map((r) => { const o = Object.assign({}, r.base); cols.forEach((c, i) => { o[c[0]] = r.ctrls[i].read(); }); return o; });
    return box;
  }
  function settingsSection(sec, st) {
    const current = st.settings[sec.key];
    const form = h("form", { "data-setting": sec.key });
    let read;
    if (sec.array) {
      const ed = rowsEditor(sec.array, current);
      form.appendChild(ed);
      read = () => ed.read();
    } else {
      const ctrls = sec.fields.map((fd) => {
        if (fd[2] === "rows") { const ed = rowsEditor(fd[3], current[fd[0]]); return { fd: fd, el: ed, node: h("fieldset", { class: "field span-all" }, [h("legend", { text: fd[1] }), fd[4] ? h("p", { class: "hint", text: fd[4] }) : null, ed]) }; }
        const el = control(fd[2], current[fd[0]], fd[5]);
        return { fd: fd, el: el, node: fd[2] === "bool" ? h("fieldset", { class: "field " + (fd[3] || "") }, [h("legend", { text: fd[1] }), el]) : field(fd[1], el, fd[4], fd[3]) };
      });
      form.appendChild(h("div", { class: "grid-fields" }, ctrls.map((c) => c.node)));
      // Start from the full stored value so no field is ever dropped.
      read = () => { const v = Object.assign({}, current); ctrls.forEach((c) => { v[c.fd[0]] = c.el.read(); }); return v; };
    }
    form.appendChild(h("div", { class: "actions" }, h("button", { type: "submit", class: "btn btn--small", text: "Save " + sec.title.toLowerCase() })));
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      let value;
      try { value = read(); } catch (e) { toast(sec.title + ": " + e.message, true); return; }
      if (await act("admin_save_setting", { p_key: sec.key, p_value: value }, sec.title + " saved. Every page, email and checkout now uses it.")) { await settings(true); render(); }
    });
    return h("details", { class: "card", style: "margin-top:12px" }, [h("summary", { text: sec.title }), form]);
  }
  async function viewSettings() {
    const st = await settings(true);
    const planForms = st.plans.map((p) => {
      const name = input("text", p.name), meals = input("number", p.meals_per_week, { min: 1, step: 1 }), price = input("number", dollars(p.price_per_meal_cents), { min: 0, step: "0.01" });
      const active = tick("Offered to customers", p.active);
      const form = h("form", { class: "card", "data-plan": p.slug }, [
        h("h3", { text: p.name + ": " + F.money(p.week_cents) + " a week + " + (p.delivery_fee_cents ? F.money(p.delivery_fee_cents) + " delivery = " + F.money(p.week_total_cents) : "free delivery") + (p.founding ? " (Founding 24 plan)" : "") }),
        h("div", { class: "grid-fields grid-fields--4" }, [field("Name", name), field("Meals per week", meals), field("Price per meal ($)", price), h("div", { class: "field" }, active)]),
        h("div", { class: "actions" }, h("button", { type: "submit", class: "btn btn--small", text: "Save " + p.name }))
      ]);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const c = cents(price.value), m = parseInt(meals.value, 10);
        if (!(c > 0) || !(m > 0)) { toast("Enter the meals per week and a price per meal.", true); return; }
        if (!confirm("Save " + name.value + " at " + m + " meals a week, " + F.money(c) + " a meal (" + F.money(c * m) + " a week)?\n\nThis changes the price on every page, in checkout and in emails. Founding 24 members keep their locked price.")) return;
        if (await act("admin_save_plan", { p_slug: p.slug, p_name: name.value.trim(), p_meals: m, p_price_cents: c, p_active: active.box.checked }, "Plan saved.")) { await settings(true); render(); }
      });
      return form;
    });
    const guideForms = st.guides.map((g) => {
      const title = input("text", g.title), summary = input("text", g.summary), body = textarea(g.body, { style: "min-height:220px" });
      const form = h("form", { "data-guide": g.slug }, [
        h("div", { class: "grid-fields" }, [field("Title", title), field("One-line summary", summary),
          field("Guide text", body, "Plain text. Start a line with \"## \" for a heading and \"- \" for a list item.", "span-all")]),
        h("div", { class: "actions" }, h("button", { type: "submit", class: "btn btn--small", text: "Save guide" }))
      ]);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (await act("admin_save_guide", { p_slug: g.slug, p_title: title.value.trim(), p_summary: summary.value.trim(), p_body: body.value }, "Guide saved.")) { await settings(true); render(); }
      });
      return h("details", { class: "card", style: "margin-top:12px" }, [h("summary", {}, [g.title + " ", g.body.trim() ? pill("written", "pill--ok") : pill("blank", "pill--warn")]), form]);
    });
    return [
      h("h1", { text: "Settings" }),
      h("p", { class: "small muted", text: "This is the one place to edit offer text, prices, dates and guarantee wording. A change here updates every page, email and checkout at once. Every change is logged." }),
      h("h2", { text: "Plans and prices" }), h("div", { class: "cards" }, planForms),
      h("h2", { text: "Offer, dates and rules" })
    ].concat(SECTIONS.map((s) => settingsSection(s, st))).concat([
      h("h2", { text: "Square account" }), squareCard(),
      h("h2", { text: "The three included guides" })
    ]).concat(guideForms).concat([
      h("h2", { text: "Staff" }),
      h("div", { class: "card" }, [h("ul", { class: "items" }, (st.staff || []).map((s) => h("li", { text: (s.name ? s.name + ", " : "") + s.email }))),
        h("p", { class: "small muted", text: "Staff are added in the database (table: staff)." })]),
      h("h2", { text: "Your sign-in password" }), passwordForm()
    ]);
  }

  // Shows whether the owner's Square account is connected. The keys themselves live in Supabase
  // (Edge Functions, Secrets) and are never shown here.
  function squareCard() {
    const out = h("div", { id: "square-status", "aria-live": "polite" });
    const line = (label, value, ok) => h("li", {}, [h("b", { text: label + ": " }), value + " ", ok === undefined ? null : pill(ok ? "ok" : "to do", ok ? "pill--ok" : "pill--warn")]);
    const check = btn("Check Square connection", async () => {
      out.replaceChildren(h("p", { class: "small muted", text: "Asking Square..." }));
      let sq = null;
      try {
        const r = await F.sb.functions.invoke("payments", { body: { action: "square_status" } });
        if (!r.error && r.data && r.data.ok) sq = r.data.square;
      } catch (e) { sq = null; }
      if (!sq) { out.replaceChildren(h("div", { class: "callout callout--warn", role: "alert" }, h("p", { text: "Could not check Square just now. Sign in again and retry. If it keeps failing, the payments function may need to be deployed again." }))); return; }
      const loc = sq.location;
      out.replaceChildren(
        h("ul", { class: "items" }, [
          line("Mode", sq.environment === "sandbox" ? "Sandbox (test payments only, no real money)" : "Live"),
          line("Access token", sq.access_token_set ? "saved" : "not saved", !!sq.access_token_set),
          line("Webhook signature key", sq.webhook_key_set ? "saved" : "not saved", !!sq.webhook_key_set),
          loc ? line("Square account", [loc.business_name, loc.name].filter(Boolean).join(", ") + " (" + (loc.currency || "?") + ")", loc.currency === "CAD" && loc.status === "ACTIVE") : null,
          loc ? line("Card payments", loc.card_processing ? "switched on" : "not switched on", !!loc.card_processing) : null,
          h("li", {}, [h("b", { text: "Webhook address to enter in Square: " }), h("code", { text: sq.webhook_url })])
        ]),
        sq.ready
          ? h("div", { class: "callout callout--cream" }, h("p", { text: "Square is connected. Choose \"Square (card)\" as the gateway under Payment gateway to start taking card payments." }))
          : h("div", { class: "callout callout--warn", role: "alert" }, [h("p", { text: "Square is not ready yet:" }), h("ul", { class: "items", id: "square-problems" }, sq.problems.map((x) => h("li", { text: x })))])
      );
    }, "btn--ghost");
    return h("div", { class: "card", id: "square-card" }, [
      h("p", { class: "small muted", text: "Card payments go through your own Square account, on Square's payment page. The money lands in your Square balance like any other Square sale. Your Square keys are saved in Supabase (Edge Functions, Secrets), never on this page. The setup guide lists the three values to save." }),
      h("div", { class: "actions" }, check), out
    ]);
  }

  // Lets the signed-in staff member set or change their own password. Nobody else ever sees it.
  function passwordForm() {
    const a = input("password", "", { autocomplete: "new-password", minlength: 12, required: true });
    const b = input("password", "", { autocomplete: "new-password", minlength: 12, required: true });
    const form = h("form", { class: "card", id: "password-form" }, [
      h("p", { class: "small muted", text: "Set a password so you can sign in without waiting for an emailed code. At least 12 characters. It applies to the account you are signed in with now." }),
      h("div", { class: "grid-fields" }, [field("New password", a), field("New password again", b)]),
      h("div", { class: "actions" }, h("button", { type: "submit", class: "btn btn--small", text: "Save password" }))
    ]);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (a.value.length < 12) { toast("Use at least 12 characters.", true); return; }
      if (a.value !== b.value) { toast("The two passwords do not match.", true); return; }
      const r = await F.sb.auth.updateUser({ password: a.value });
      if (r.error) { toast(r.error.message || "Could not save the password.", true); return; }
      a.value = ""; b.value = ""; toast("Password saved.");
    });
    return form;
  }

  // ---------------------------------------------------------------- emails and changes
  async function viewEmails() {
    const [out, audit] = await Promise.all([F.rpc("admin_outbox"), F.rpc("admin_audit")]);
    const failed = out.filter((e) => e.status === "failed").length;
    return [
      h("h1", { text: "Emails and recent changes" }),
      h("h2", { text: "Email log (latest 200)" }),
      failed ? h("div", { class: "callout callout--warn", style: "margin-bottom:12px" }, [
        h("p", { text: failed + " email(s) in this list failed to send." }),
        h("div", { class: "actions" }, btn("Retry failed emails", async () => {
          if (!confirm("Put every failed email back in the queue? They will be sent again on the next run.")) return;
          const r = await act("admin_retry_failed_emails", {});
          if (r) { toast(r.requeued + " email(s) put back in the queue."); render(); }
        }))]) : null,
      table(["To", "Email", "Status", "#Attempts", "Queued", "Sent", "Last error"], out.map((e) => [e.to_email, e.template.replace(/_/g, " "),
        pill(e.status, e.status === "sent" ? "pill--ok" : e.status === "failed" ? "pill--warn" : ""), String(e.attempts), ts(e.created_at), e.sent_at ? ts(e.sent_at) : "", e.last_error || ""]), { empty: "No emails queued yet." }),
      h("h2", { text: "Recent changes (latest 200)" }),
      table(["When", "Who", "Action", "Record", "Detail"], audit.map((a) => [ts(a.created_at), a.actor || "system", a.action.replace(/_/g, " "), (a.entity || "") + (a.entity_id ? " " + String(a.entity_id).slice(0, 13) : ""),
        a.detail ? h("span", { class: "small muted", text: JSON.stringify(a.detail).slice(0, 160) }) : ""]), { empty: "No changes logged yet." })
    ];
  }

  // ---------------------------------------------------------------- router and sign-in
  const VIEWS = [
    ["dashboard", "Dashboard", viewDashboard], ["production", "Production", viewProduction], ["run", "Run sheet", viewRun],
    ["customers", "Customers", viewCustomers], ["payments", "Payments", viewPayments], ["menu", "Menu", viewMenu],
    ["guarantee", "Guarantee", viewGuarantee], ["waitlist", "Waitlist", viewWaitlist], ["settings", "Settings", viewSettings], ["emails", "Emails", viewEmails]
  ];
  let staff = false, renderSeq = 0;
  async function render() {
    if (!staff) return;
    closeLabels();
    const key = (location.hash || "#dashboard").slice(1);
    const view = VIEWS.filter((v) => v[0] === key)[0] || VIEWS[0];
    navEl.replaceChildren(h("div", { class: "inner" }, VIEWS.map((v) => h("a", { href: "#" + v[0], "aria-current": v === view ? "page" : null, text: v[1],
      onclick: () => { if (location.hash === "#" + v[0]) render(); } }))));   // tapping the current tab refreshes it
    const cur = navEl.querySelector('[aria-current="page"]');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "nearest" });
    const seq = ++renderSeq;
    const y = window.scrollY;
    main.setAttribute("aria-busy", "true");
    try {
      const nodes = await view[2]();
      if (seq !== renderSeq) return;
      main.replaceChildren.apply(main, nodes.filter(Boolean));
      main.setAttribute("data-view", view[0]);
      window.scrollTo(0, main.getAttribute("data-last") === view[0] ? y : 0);
      main.setAttribute("data-last", view[0]);
    } catch (e) {
      if (seq !== renderSeq) return;
      main.replaceChildren(h("div", { class: "callout callout--warn", role: "alert" }, [h("p", { text: errText(e) }), h("div", { class: "actions" }, btn("Try again", render, "btn--ghost"))]));
    } finally { if (seq === renderSeq) main.removeAttribute("aria-busy"); }
  }

  function showSignIn(message) {
    staff = false; navEl.hidden = true; signOutBtn.hidden = true;
    const email = input("email", "", { autocomplete: "email", required: true });
    const code = input("text", "", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 8, required: true });
    const note = h("p", { class: "form-msg", hidden: true, role: "alert" });
    const say = (t, ok) => { note.hidden = false; note.className = "form-msg" + (ok ? " form-msg--ok" : ""); note.textContent = t; };
    const step2 = h("form", { class: "form", hidden: true }, [field("6-digit code from the email", code), h("button", { type: "submit", class: "btn btn--block", text: "Sign in" })]);
    const pass = input("password", "", { autocomplete: "current-password" });
    const passField = field("Password", pass);
    const passBtn = h("button", { type: "submit", class: "btn btn--block", text: "Sign in with password" });
    const codeBtn = h("button", { type: "button", class: "btn btn--ghost btn--block", style: "margin-top:10px", text: "Email me a sign-in code" });
    const step1 = h("form", { class: "form" }, [field("Staff email", email), passField, passBtn, codeBtn]);
    step1.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!pass.value) { say("Enter your password, or ask for a sign-in code by email."); pass.focus(); return; }
      const r = await F.sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
      if (r.error) { pass.value = ""; say("That email and password did not match."); return; }
      boot();
    });
    codeBtn.addEventListener("click", async () => {
      if (!email.reportValidity()) return;
      const r = await F.sb.auth.signInWithOtp({ email: email.value.trim(), options: { shouldCreateUser: true } });
      if (r.error) { say("The code email could not be sent (" + (r.error.message || "unknown error") + "). Sign in with your password, or try again in a few minutes."); return; }
      say("Code sent to " + email.value.trim() + ". Enter it below.", true);
      passField.hidden = true; passBtn.hidden = true;
      step2.hidden = false; code.focus();
    });
    step2.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const r = await F.sb.auth.verifyOtp({ email: email.value.trim(), token: code.value.trim(), type: "email" });
      if (r.error) { say("That code did not work. Check it, or send a new one."); return; }
      boot();
    });
    main.replaceChildren(h("div", { class: "card signin" }, [h("h1", { text: "Staff sign-in" }), message ? h("p", { class: "form-msg", text: message }) : null,
      h("p", { class: "small muted", text: "Sign in with your staff email and password. No password yet? We can email you a one-time code." }), step1, note, step2]));
  }
  async function boot() {
    if (!F.configured) { main.replaceChildren(h("div", { class: "callout callout--warn", role: "alert" }, h("p", { text: "This site is not connected to its database yet. Add the Supabase URL and key to assets/js/config.js." }))); return; }
    const s = await F.sb.auth.getSession();
    if (!s.data || !s.data.session) { showSignIn(); return; }
    let me;
    try { me = await F.rpc("my_account"); } catch (e) { showSignIn(errText(e)); return; }
    signOutBtn.hidden = false;
    if (!me || !me.signed_in) { showSignIn(); return; }
    if (!me.is_staff) {
      staff = false; navEl.hidden = true;
      main.replaceChildren(h("div", { class: "card signin" }, [h("h1", { text: "Staff only" }), h("p", { text: "This account is not a staff account." }),
        h("p", { class: "small muted", text: "Signed in as " + (me.email || "") + "." }),
        h("div", { class: "actions" }, btn("Sign out", signOut, "btn--ghost"))]));
      return;
    }
    staff = true; navEl.hidden = false;
    render();
  }
  async function signOut() { try { await F.sb.auth.signOut(); } catch (e) { /* already signed out */ } state.settings = null; showSignIn(); }
  signOutBtn.addEventListener("click", signOut);
  window.addEventListener("hashchange", render);
  boot();
})();
