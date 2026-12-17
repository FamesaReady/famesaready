/* Waitlist: capture demand after the 24 fill or after the deadline. No discount, no added perks.
   Double opt-in: the form asks the `waitlist` function to email a link. Nobody is on the list
   until they open that link, which brings them back here with ?confirm=<token>. */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA, h = F.h, reason = F.param("reason") || "";
  var leads = {
    out_of_area: ["We are not in your area yet.", "FAMESA Ready delivers across Winnipeg and up to 5 km outside the Perimeter. Leave your details and we will email you if that changes."],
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
  var support = "";
  F.site().then(function (s) { support = s.brand.support_email || ""; }).catch(function () {});
  function say(text, withSupport) {
    var parts = [text];
    if (withSupport && support) parts.push(" Or email ", h("a", { href: "mailto:" + support + "?subject=" + encodeURIComponent("FAMESA Ready waitlist"), text: support }), ".");
    F.set("#msg", h("p", { class: "form-msg" }, parts));
  }
  function done(kind, title, lines) {
    F.set("#msg", null);
    F.$("#wl-form").hidden = true;
    var box = F.$("#wl-done"); box.hidden = false;
    F.set(box, h("div", { class: "callout" + (kind ? " callout--" + kind : ""), tabindex: "-1" }, [h("h2", { text: title })].concat(lines.map(function (l) { return h("p", { text: l }); }))));
    box.firstChild.focus();
  }

  // ---------------------------------------------------------------- the emailed link
  var token = F.param("confirm");
  if (token) {
    // Take the token out of the address bar so it is not kept in history or shared by accident.
    if (window.history && history.replaceState) history.replaceState(null, "", location.pathname);
    F.set("#wl-title", "Confirming your email.");
    F.set("#wl-lead", "One moment.");
    F.$("#wl-form").hidden = true;
    F.rpc("waitlist_verify", { p_token: token }).then(function (r) {
      if (r.ok) {
        F.set("#wl-title", "Your email is confirmed.");
        F.set("#wl-lead", "Thank you. You do not need to do anything else.");
        done("", r.position ? "You are #" + r.position + " on the waitlist." : "You are on our list.", ["We will email you when a spot opens."]);
        return;
      }
      if (r.error === "rate_limited") {
        F.set("#wl-title", "Please try again shortly.");
        F.set("#wl-lead", "Too many tries. Wait a few minutes, then open the link in your email again.");
        return;
      }
      F.set("#wl-title", "That link did not work.");
      F.set("#wl-lead", "It has expired or a newer one was sent. Enter your details again and we will email you a new link.");
      F.$("#wl-form").hidden = false;
    }).catch(function (e) { F.fail("#msg", e); });
  }

  // ---------------------------------------------------------------- the form
  F.$("#wl-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var name = F.$("#wl-name"), email = F.$("#wl-email");
    var ok = F.fieldError(name, name.value.trim().length < 2 ? "Please enter your name." : "");
    ok = F.fieldError(email, /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim()) ? "" : "Please enter a valid email address.") && ok;
    if (!ok) { (name.getAttribute("aria-invalid") === "true" ? name : email).focus(); return; }
    var btn = ev.target.querySelector("button[type=submit]"); btn.disabled = true;
    var sentTo = email.value.trim();
    F.sb.functions.invoke("waitlist", { body: { name: name.value, email: sentTo, phone: F.$("#wl-phone").value, plan_interest: F.$("#wl-plan").value, reason: reason, hp: (F.$("#wl-hp") || {}).value || "" } }).then(function (res) {
      btn.disabled = false;
      var r = res.data;
      if (res.error || !r) {   // the email service is not set up, or the email could not be sent
        if (window.console) console.error(res.error || "no response");
        say("We could not send the confirmation email. Please try again in a few minutes.", true);
        return;
      }
      if (!r.ok) {
        say(r.error === "rate_limited" ? "Too many tries. Please try again in an hour."
          : r.error === "too_many_emails" ? "We have already sent a few emails to that address today. Look in your spam folder, or try again tomorrow."
          : r.error === "try_later" ? "We cannot send more confirmation emails today. Please try again tomorrow."
          : "Please check your name and email.", r.error === "too_many_emails" || r.error === "try_later");
        return;
      }
      F.set("#wl-title", "Check your email.");
      F.set("#wl-lead", "One more step and you are on the waitlist.");
      done("", "We sent a link to " + sentTo + ".", [
        "Open the email and choose \"Confirm my email\". You are on the waitlist once you have done that.",
        "No email after a few minutes? Look in your spam folder. If you have confirmed before, you are already on the list."
      ]);
    }).catch(function (e) { btn.disabled = false; if (window.console) console.error(e); say("We could not send the confirmation email. Please try again in a few minutes.", true); });
  });
});
