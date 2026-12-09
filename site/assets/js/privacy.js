document.addEventListener("DOMContentLoaded", function () {
  "use strict";
  var F = window.FAMESA;
  F.site().then(function (s) {
    if (s.brand.support_email) F.set("#privacy-contact", ["To see, correct or delete your information, email ", F.h("a", { href: "mailto:" + s.brand.support_email, text: s.brand.support_email }), "."]);
  }).catch(function () {});
});
