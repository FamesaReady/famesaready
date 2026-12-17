/* FAMESA Ready: shared page code.
   Offer text, prices, dates and guarantee wording are never written into a page.
   They are loaded from the database (get_site) so one admin edit updates every page. */
(function () {
  "use strict";
  var cfg = window.FAMESA_CONFIG || {};
  var F = (window.FAMESA = {});
  var TZ = "America/Winnipeg";

  var KEY = cfg.SUPABASE_KEY || cfg.SUPABASE_ANON_KEY;   // the publishable key (or the older anon key)
  F.configured = !!(cfg.SUPABASE_URL && KEY && window.supabase);
  F.sb = F.configured
    ? window.supabase.createClient(cfg.SUPABASE_URL, KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "famesa-ready-auth" }
      })
    : null;

  // Before the back end is connected (config.js empty) the site runs as a "coming soon" site from
  // snapshot.js: it can show the offer, plans, menu and guides, but takes no orders or sign-ups.
  var SNAP = !F.configured && window.FAMESA_SNAPSHOT ? window.FAMESA_SNAPSHOT : null;
  F.offline = !!SNAP;
  F.rpc = async function (fn, args) {
    if (SNAP && Object.prototype.hasOwnProperty.call(SNAP, fn)) {
      var copy = JSON.parse(JSON.stringify(SNAP[fn]));
      // The snapshot cannot count sales, but it must still close the offer once the deadline has passed.
      if (fn === "get_site" && copy.founding && copy.founding.status && copy.founding.status.open) {
        var today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        if (today > copy.founding.deadline) copy.founding.status = Object.assign(copy.founding.status, { open: false, reason: "deadline" });
      }
      return copy;
    }
    if (!F.sb) throw new Error("not_configured");
    var res = await F.sb.rpc(fn, args || {});
    if (res.error) throw res.error;
    return res.data;
  };

  var sitePromise = null;
  F.site = function (force) {
    if (!sitePromise || force) sitePromise = F.rpc("get_site");
    return sitePromise;
  };

  // ---------------------------------------------------------------- formatting
  F.money = function (cents) {
    var n = (cents || 0) / 100;
    return "$" + (Number.isInteger(n) ? String(n) : n.toFixed(2));
  };
  function parts(dateStr) { var p = String(dateStr).slice(0, 10).split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)); }
  F.longDate = function (d) { return new Intl.DateTimeFormat("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(parts(d)); };
  F.dayDate = function (d) { return new Intl.DateTimeFormat("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(parts(d)); };
  F.plainDate = function (d) { return new Intl.DateTimeFormat("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(parts(d)); };
  F.monthName = function (d) { return new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }).format(parts(d)); };
  F.weekday = function (d, plusDays) { var x = parts(d); x.setUTCDate(x.getUTCDate() + (plusDays || 0)); return new Intl.DateTimeFormat("en-CA", { weekday: "long", timeZone: "UTC" }).format(x); };
  F.addDays = function (d, n) { var x = parts(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  // Instants (order window open/close) are always shown in Winnipeg time.
  F.when = function (ts) { return new Intl.DateTimeFormat("en-CA", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ }).format(new Date(ts)); };
  F.whenEnd = function (ts) { return F.when(ts).replace(/\.$/, ""); };   // for the end of a sentence: no "p.m.."
  F.dateOf = function (ts) { return new Intl.DateTimeFormat("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: TZ }).format(new Date(ts)); };

  // Fills {placeholders} in admin-edited text from the plan prices and dates.
  F.fill = function (text, site) {
    var f = site.founding || {}, d = site.delivery || {};
    var plan = (site.plans || []).filter(function (p) { return p.founding; })[0] || {};
    var map = {
      cap: f.cap, plan: plan.name, meals: plan.meals_per_week,
      week_price: F.money(plan.week_cents), per_meal: F.money(plan.price_per_meal_cents),
      weeks: f.commitment_weeks, upfront: F.money(f.upfront_cents),
      lock_months: f.price_lock_months, delivery_fee: F.money(d.fee_cents),
      credit: F.money(f.credit_cents), min_guests: f.credit_min_guests,
      expiry_months: f.credit_expiry_months, deadline: f.deadline ? F.plainDate(f.deadline) : ""
    };
    return String(text || "").replace(/\{(\w+)\}/g, function (m, k) { return map[k] === undefined || map[k] === null ? m : map[k]; });
  };

  // ---------------------------------------------------------------- DOM
  // h("div", {class: "card"}, [child, "text"])  Text is always inserted as text, never as HTML.
  F.h = function (tag, attrs, children) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v === null || v === undefined) return;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, v);
    });
    [].concat(children === undefined || children === null ? [] : children).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    });
    return el;
  };
  F.$ = function (sel, root) { return (root || document).querySelector(sel); };
  F.set = function (sel, content) {
    var el = typeof sel === "string" ? F.$(sel) : sel;
    if (!el) return;
    el.classList.remove("skeleton");
    el.replaceChildren.apply(el, [].concat(content === null || content === undefined ? [] : content).map(function (c) {
      return typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c;
    }));
  };
  F.param = function (k) { return new URLSearchParams(location.search).get(k); };

  // Safe link for admin-supplied photo URLs: https only.
  F.safeUrl = function (u) { return /^https:\/\//i.test(u || "") ? u : null; };

  // ---------------------------------------------------------------- header and footer
  var NAV = [["menu.html", "This Month's Menu"], ["how-it-works.html", "How It Works"], ["guides.html", "Guides"], ["account.html", "Account"]];
  var ASSETS = (document.currentScript && document.currentScript.src || "assets/js/app.js").replace(/js\/app\.js.*$/, "");
  // Header: the FAMESA Ready logo. Footer (dark background): the text wordmark.
  function logo() {
    return F.h("a", { class: "logo", href: "index.html", "aria-label": "FAMESA Ready home" },
      F.h("img", { src: ASSETS + "img/famesa-ready-logo.png", alt: "FAMESA Ready", width: 900, height: 301 }));
  }
  function wordmark() {
    return F.h("a", { class: "wordmark", href: "index.html", "aria-label": "FAMESA Ready home" }, [F.h("b", { text: "FAMESA" }), F.h("span", { text: "READY" })]);
  }
  F.chrome = function () {
    var here = location.pathname.split("/").pop() || "index.html";
    var nav = F.h("nav", { class: "nav", id: "site-nav", "aria-label": "Main" }, NAV.map(function (n) {
      return F.h("a", { href: n[0], "aria-current": here === n[0] ? "page" : null, text: n[1] });
    }));
    var toggle = F.h("button", { class: "nav-toggle", type: "button", "aria-expanded": "false", "aria-controls": "site-nav", text: "Menu",
      onclick: function () { var open = nav.classList.toggle("is-open"); toggle.setAttribute("aria-expanded", open ? "true" : "false"); } });
    var header = F.$("#site-header");
    if (header) header.replaceChildren(F.h("div", { class: "wrap" }, [logo(), toggle, nav]));

    var footer = F.$("#site-footer");
    if (footer) {
      var year = new Date().getFullYear();
      var contact = F.h("ul", { id: "footer-contact" }, [F.h("li", {}, F.h("a", { href: "account.html", text: "Your account" })), F.h("li", {}, F.h("a", { href: "privacy.html", text: "Privacy" }))]);
      footer.replaceChildren(F.h("div", { class: "wrap" }, [
        F.h("div", { class: "footer-grid" }, [
          F.h("div", {}, [wordmark(), F.h("p", { id: "footer-line", style: "margin-top:14px" }, "Winnipeg, Manitoba")]),
          F.h("div", {}, [F.h("h2", { text: "Explore" }), F.h("ul", {}, NAV.slice(0, 3).map(function (n) { return F.h("li", {}, F.h("a", { href: n[0], text: n[1] })); }))]),
          F.h("div", {}, [F.h("h2", { text: "Contact" }), contact])
        ]),
        F.h("div", { class: "footer-bottom" }, "© " + year + " FAMESA Ready. Winnipeg, Manitoba.")
      ]));
      if (F.configured || F.offline) F.site().then(function (s) {
        F.set("#footer-line", s.brand.positioning + " Winnipeg, Manitoba.");
        if (s.brand.instagram) contact.prepend(F.h("li", {}, F.h("a", { href: "https://www.instagram.com/" + s.brand.instagram + "/", rel: "noopener", text: "Instagram @" + s.brand.instagram })));
        if (s.brand.support_email) contact.prepend(F.h("li", {}, F.h("a", { href: "mailto:" + s.brand.support_email, text: s.brand.support_email })));
      }).catch(function () {});
    }
  };

  // Shown in place of page content when the site cannot reach the database.
  F.fail = function (target, err) {
    if (window.console) console.error(err);
    var msg = !F.configured
      ? "This site is not connected to its database yet. Add the Supabase URL and key to assets/js/config.js."
      : "We could not load the latest details. Please refresh the page in a moment.";
    F.set(target, F.h("div", { class: "callout callout--warn", role: "alert" }, F.h("p", { text: msg })));
  };

  // ---------------------------------------------------------------- dishes
  F.containsLine = function (dish) { return dish.contains ? "Contains: " + dish.contains : "Allergens: not listed for this dish. If you have a food allergy, ask us before you order."; };

  // One dish card. opts: { qty, onChange, max, myAllergens } adds a stepper for picking.
  F.dishCard = function (dish, opts) {
    opts = opts || {};
    var photo = F.safeUrl(dish.photo_url);
    var match = (opts.myAllergens || []).filter(function (a) { return (dish.allergens || []).indexOf(a) >= 0; });
    var kids = [
      photo ? F.h("img", { src: photo, alt: dish.name, loading: "lazy", width: 800, height: 600 }) : null,
      F.h("div", {}, [F.h("span", { class: "tag" + (dish.slot === "champion" ? " tag--red" : ""), text: dish.slot_label })]),
      F.h("h3", { text: dish.name }),
      dish.description ? F.h("p", { class: "meta", text: dish.description }) : null,
      dish.ingredients ? F.h("p", { class: "meta" }, [F.h("b", { text: "Ingredients: " }), dish.ingredients]) : null,
      F.h("p", { class: "meta contains", text: F.containsLine(dish) }),
      match.length ? F.h("p", { class: "allergy-match", role: "note", text: "Matches an allergy you saved. Please check before picking." }) : null,
      !match.length && (opts.myAllergens || []).length && !dish.contains ? F.h("p", { class: "allergy-match", role: "note", text: "You saved an allergy and this dish has no allergen list. Ask us before picking." }) : null,
      dish.eat_first ? F.h("p", { class: "meta" }, [F.h("b", { text: "Eat first: " }), dish.eat_first.label + " (" + dish.eat_first.text.toLowerCase() + ")"]) : null,
      dish.calories ? F.h("p", { class: "meta small", text: [dish.calories + " cal", dish.protein_g != null ? dish.protein_g + " g protein" : null, dish.carbs_g != null ? dish.carbs_g + " g carbs" : null, dish.fat_g != null ? dish.fat_g + " g fat" : null].filter(Boolean).join(" · ") }) : null
    ];
    if (opts.onChange) {
      if (dish.sold_out && !opts.qty) kids.push(F.h("p", { class: "muted", text: "Sold out this week" }));
      else {
        var out = F.h("output", { "aria-live": "polite", text: String(opts.qty || 0) });
        var minus = F.h("button", { type: "button", "aria-label": "One fewer " + dish.name, text: "−", disabled: !(opts.qty > 0), onclick: function () { opts.onChange(dish, -1); } });
        var plus = F.h("button", { type: "button", "aria-label": "One more " + dish.name, text: "+", disabled: opts.max !== undefined && (opts.qty || 0) >= opts.max, onclick: function () { opts.onChange(dish, 1); } });
        kids.push(F.h("div", { class: "stepper", role: "group", "aria-label": "Quantity of " + dish.name }, [minus, out, plus]));
      }
    }
    return F.h("article", { class: "card dish" + (dish.sold_out ? " is-sold" : "") }, kids);
  };

  // Meal picker used by checkout and by the account. Calls onChange(picks, total) on every tap.
  // picks is { dish_id: quantity }.
  F.picker = function (mount, menu, meals, initial, opts) {
    opts = opts || {};
    var picks = Object.assign({}, initial || {});
    function total() { return Object.keys(picks).reduce(function (s, k) { return s + picks[k]; }, 0); }
    function draw() {
      var left = meals - total();
      F.set(mount, F.h("div", { class: "grid grid--2" }, menu.dishes.map(function (d) {
        var q = picks[d.id] || 0;
        var cap = q + left;
        if (opts.maxPerDish) cap = Math.min(cap, opts.maxPerDish);
        if (d.remaining !== null && d.remaining !== undefined) cap = Math.min(cap, d.remaining + (initial && initial[d.id] ? initial[d.id] : 0));
        return F.dishCard(d, { qty: q, max: cap, myAllergens: opts.myAllergens, onChange: function (dish, delta) {
          var nq = Math.max(0, (picks[dish.id] || 0) + delta);
          if (nq) picks[dish.id] = nq; else delete picks[dish.id];
          draw();
        } });
      })));
      if (opts.onChange) opts.onChange(picks, total());
    }
    draw();
    return { get: function () { return Object.keys(picks).map(function (k) { return { dish_id: k, quantity: picks[k] }; }); }, total: total,
             set: function (items) { picks = {}; (items || []).forEach(function (i) { picks[i.dish_id] = i.quantity; }); draw(); } };
  };

  // The eight slots, shown without dishes while a month's menu is still being set.
  F.SLOTS = [["Champion", 1, "The most popular dish from last month."], ["New Dishes", 3, "New each month."], ["Seasonal Dishes", 4, "One vegan, one pasta, one land protein, one sea protein. They stay for the season."]];

  // ---------------------------------------------------------------- forms
  F.postalOk = function (v) { return /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/.test((v || "").trim()); };
  function prefixMatch(postal, list) {
    var p = (postal || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return (list || []).some(function (pre) { return pre && p.indexOf(String(pre).toUpperCase()) === 0; });
  }
  // "excluded_prefixes" (Brandon: R7A, R7B, R7C) are never served, whatever the other lists say.
  function excluded(postal, site) { return prefixMatch(postal, site.delivery.excluded_prefixes); }
  F.inArea = function (postal, site) { return !excluded(postal, site) && prefixMatch(postal, site.delivery.postal_prefixes); };
  // Manitoba postal codes outside Winnipeg ("nearby_prefixes", R by default): the customer gives
  // their town, which is written into the delivery notes and shown to staff as "Out of town".
  F.nearArea = function (postal, site) { return !excluded(postal, site) && !F.inArea(postal, site) && prefixMatch(postal, site.delivery.nearby_prefixes); };
  F.AREA_TEXT = "We deliver across Manitoba, except Brandon.";
  F.NEARBY_NOTE = "Out of town";
  F.fieldError = function (input, msg) {
    var id = input.id + "-error", el = document.getElementById(id);
    if (!el) {
      el = F.h("span", { class: "error", id: id });
      (input.closest(".field") || input.parentNode).appendChild(el);
      input.setAttribute("aria-describedby", ((input.getAttribute("aria-describedby") || "") + " " + id).trim());
    }
    el.textContent = msg || "";
    input.setAttribute("aria-invalid", msg ? "true" : "false");
    return !msg;
  };

  // Countdown text to an instant: "2 days 4 hours", "3 hours 12 minutes".
  // F.clock(serverNow) records the gap between this device's clock and the server's,
  // so a countdown is right even when the phone's clock is not.
  var skew = 0;
  F.clock = function (serverNow) { if (serverNow) skew = new Date(serverNow) - Date.now(); };
  F.now = function () { return Date.now() + skew; };
  F.countdown = function (ts) {
    var ms = new Date(ts) - F.now();
    if (ms <= 0) return "now";
    var m = Math.floor(ms / 60000), d = Math.floor(m / 1440), hrs = Math.floor((m % 1440) / 60), min = m % 60;
    function pl(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
    if (d > 0) return pl(d, "day") + " " + pl(hrs, "hour");
    if (hrs > 0) return pl(hrs, "hour") + " " + pl(min, "minute");
    return pl(Math.max(min, 1), "minute");
  };

  document.addEventListener("DOMContentLoaded", F.chrome);
})();
