/* Guides: host the three included guides. Content is written in admin. */
(function () {
  "use strict";
  var F = window.FAMESA, h = F.h;
  // Plain text to elements: "## " starts a heading, "- " a list item, blank line a new paragraph.
  F.renderText = function (body) {
    var out = [], list = null, para = [];
    function flush() { if (para.length) { out.push(h("p", { text: para.join(" ") })); para = []; } }
    String(body || "").split(/\r?\n/).forEach(function (line) {
      var t = line.trim();
      if (/^##\s+/.test(t)) { flush(); list = null; out.push(h("h3", { text: t.replace(/^##\s+/, "") })); }
      else if (/^-\s+/.test(t)) { flush(); if (!list) { list = h("ul"); out.push(list); } list.appendChild(h("li", { text: t.replace(/^-\s+/, "") })); }
      else if (!t) { flush(); list = null; }
      else { list = null; para.push(t); }
    });
    flush();
    return out;
  };
  document.addEventListener("DOMContentLoaded", function () {
    if (!F.$("#guides")) return;
    F.rpc("get_guides").then(function (guides) {
      F.set("#guides", guides.map(function (g) {
        var body = (g.body || "").trim();
        return h("section", { id: g.slug }, [h("h2", { text: g.title }), g.summary ? h("p", { class: "muted", text: g.summary }) : null]
          .concat(body ? F.renderText(body) : [h("p", { text: "This guide is being finalised." })]));
      }));
      if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
    }).catch(function (e) { F.fail("#guides", e); });
  });
})();
