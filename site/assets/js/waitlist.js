/* Waitlist: capture demand after the 24 fill or after the deadline. No discount, no added perks. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h, reason = F.param("reason") || "";
  var leads = {
    out_of_area: ["We are not in your area yet.", "FAMESA Ready delivers to Winnipeg addresses only at launch. Leave your details and we will email you if that changes."],
    checkout_not_open: ["Ordering opens shortly.", "Leave your details and we will email you as soon as ordering opens."],
    founding_full: ["All spots are taken.", "Leave your details and we will email you when a spot opens."],
    after_deadline: ["Join the waitlist.", "Leave your details and we will email you when a spot opens."]
  };
  if (leads[reason]) { F.set("#wl-title", leads[reason][0]); F.set("#wl-lead", leads[reason][1]); }
  F.site().then(function (s) {
    var sel = F.$("#wl-plan"), want = F.param("plan");
    s.plans.forEach(function (p) { sel.appendChild(h("option", { value: p.slug, selected: want === p.slug, text: p.name + " (" + p.meals_per_week + " meals a week)" })); });
  }).catch(function () {});

  if (!F.configured) {   // no back end connected yet: offer email instead of a form that cannot save
    F.$("#wl-form").hidden = true;
    F.site().then(function (s) {
      var done = F.$("#wl-done"); done.hidden = false;
      var mail = s.brand.support_email;
      F.set(done, h("div", { class: "callout callout--cream" }, [h("h2", { text: "The waitlist opens shortly." }),
        h("p", {}, mail ? ["To be told first, email ", h("a", { href: "mailto:" + mail + "?subject=" + encodeURIComponent("FAMESA Ready waitlist"), text: mail }), "."] : "Please check back soon.")]));
    }).catch(function (e) { F.fail("#msg", e); });
    return;
  }
  F.$("#wl-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var name = F.$("#wl-name"), email = F.$("#wl-email");
    var ok = F.fieldError(name, name.value.trim().length < 2 ? "Please enter your name." : "");
    ok = F.fieldError(email, /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim()) ? "" : "Please enter a valid email address.") && ok;
    if (!ok) { (name.getAttribute("aria-invalid") === "true" ? name : email).focus(); return; }
    var btn = ev.target.querySelector("button[type=submit]"); btn.disabled = true;
    F.rpc("join_waitlist", { p: { name: name.value, email: email.value, phone: F.$("#wl-phone").value, plan_interest: F.$("#wl-plan").value, reason: reason } }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) { F.set("#msg", h("p", { class: "form-msg", text: r.error === "rate_limited" ? "Too many tries. Please wait a few minutes." : "Please check your name and email." })); return; }
      F.set("#msg", null);
      F.$("#wl-form").hidden = true;
      var done = F.$("#wl-done"); done.hidden = false;
      F.set(done, h("div", { class: "callout", tabindex: "-1" }, [h("h2", { text: "You are #" + r.position + " on the waitlist." }), h("p", { text: "We will email you when a spot opens." })]));
      done.firstChild.focus();
    }).catch(function (e) { btn.disabled = false; F.fail("#msg", e); });
  });
});
