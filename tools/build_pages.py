#!/usr/bin/env python3
"""Writes the HTML shells into site/. Page text that states an offer, price, date or the
guarantee is NOT in these files: page scripts load it from the database (one editable source).
Run: python3 tools/build_pages.py"""
from pathlib import Path
OUT = Path(__file__).resolve().parent.parent / "site"
FONTS = "https://fonts.googleapis.com/css2?family=Jost:wght@400;500&family=Source+Sans+3:wght@400;600&display=swap"

def page(name, title, desc, body, script, noindex=False, base=False):
    robots = '\n  <meta name="robots" content="noindex">' if noindex else ""
    b = '\n  <base href="/">' if base else ""
    scripts = "".join(f'\n  <script src="assets/js/{s}" defer></script>' for s in
                      ["vendor/supabase.js", "config.js", "snapshot.js", "app.js"] + ([script] if script else []))
    (OUT / name).write_text(f"""<!doctype html>
<html lang="en-CA">
<head>
  <meta charset="utf-8">{b}
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title} | FAMESA Ready</title>
  <meta name="description" content="{desc}">{robots}
  <meta name="theme-color" content="#650604">
  <meta property="og:site_name" content="FAMESA Ready">
  <meta property="og:title" content="{title} | FAMESA Ready">
  <meta property="og:description" content="{desc}">
  <meta property="og:image" content="assets/img/famesa-ready-social.jpg">
  <link rel="icon" type="image/png" href="assets/img/famesa-ready-icon-512.png">
  <link rel="apple-touch-icon" href="assets/img/famesa-ready-apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="{FONTS}">
  <link rel="stylesheet" href="assets/css/styles.css">{scripts}
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header" id="site-header"></header>
  <main id="main">
{body}
  </main>
  <footer class="site-footer" id="site-footer"></footer>
  <noscript><p style="padding:16px">This site needs JavaScript to show current plans and take orders.</p></noscript>
</body>
</html>
""", encoding="utf-8")

DESC = "Chef-made weekly meals, delivered to homes in Winnipeg. Premium everyday meals from FAMESA Ready."

page("index.html", "Winnipeg's premium everyday meals", DESC, """    <section class="hero">
      <div class="wrap">
        <span class="eyebrow skeleton" id="teaser">&nbsp;</span>
        <h1 class="skeleton" id="headline">&nbsp;</h1>
        <p class="lead" id="sub"></p>
        <div id="spots" aria-live="polite"></div>
      </div>
    </section>

    <div id="page-error"></div>

    <section class="section" id="offer" hidden>
      <div class="wrap">
        <span class="eyebrow" id="offer-name"></span>
        <h2>The offer, exactly.</h2>
        <ul class="terms" id="terms"></ul>
      </div>
    </section>

    <section class="section section--cream">
      <div class="wrap">
        <span class="eyebrow">Plans</span>
        <h2>Three plans. One menu.</h2>
        <p class="lead" id="plans-note"></p>
        <div class="grid grid--3" id="plans" style="margin-top:20px"></div>
        <p class="small muted" id="delivery-rule" style="margin-top:14px"></p>
      </div>
    </section>

    <section class="section">
      <div class="wrap">
        <div class="callout" id="guarantee"></div>
      </div>
    </section>

    <section class="section section--cream">
      <div class="wrap">
        <span class="eyebrow">How it works</span>
        <h2>Your week, handled.</h2>
        <ol class="steps3" id="steps"></ol>
        <div class="btn-row"><a class="btn btn--ghost" href="how-it-works.html">How it works</a><a class="btn btn--ghost" href="menu.html">This month's menu</a></div>
      </div>
    </section>

    <section class="section" id="credit" hidden>
      <div class="wrap">
        <span class="eyebrow">Private dining credit</span>
        <h2 id="credit-title"></h2>
        <p class="lead" id="credit-text"></p>
        <div class="family-table" style="margin-top:20px">
          <img src="assets/img/famesa-family-table-logo-900.png" width="900" height="304" alt="FAMESA Family Table">
          <p class="small muted" style="max-width:34em;margin:0">FAMESA Family Table is Anthony's private chef business: private dinners and premium in-home dining. It is a separate service from FAMESA Ready. <span id="ft-link"></span></p>
        </div>
      </div>
    </section>

    <div class="order-bar" id="order-bar" hidden>
      <div class="wrap">
        <div class="count" id="bar-text"></div>
        <a class="btn" id="order-btn" href="checkout.html">Order</a>
      </div>
    </div>""", "home.js")

page("menu.html", "This Month's Menu", "The FAMESA Ready menu: eight chef-made dishes that run all month.", """    <section class="page-head">
      <div class="wrap">
        <span class="eyebrow">This month's menu</span>
        <h1 id="menu-title">Eight dishes. All month.</h1>
        <p class="lead">The menu does not change week to week. The same eight dishes run for the whole month, so ordering stays simple.</p>
      </div>
    </section>
    <section class="section">
      <div class="wrap">
        <div id="menu" class="stack"><p class="skeleton">&nbsp;</p></div>
        <p class="small muted" id="tier-note" style="margin-top:20px"></p>
      </div>
    </section>
    <section class="section section--cream">
      <div class="wrap">
        <span class="eyebrow">Eat-first order</span>
        <h2>One delivery day. A clear plan.</h2>
        <p class="lead">Every dish tells you when to eat it, on the menu, in your account and on the container label.</p>
        <div class="grid grid--3" id="eat-first" style="margin-top:16px"></div>
      </div>
    </section>""", "menu.js")

page("how-it-works.html", "How It Works", "How FAMESA Ready works: pick your meals, we cook, delivered to your door in Winnipeg.", """    <section class="page-head">
      <div class="wrap">
        <span class="eyebrow">How it works</span>
        <h1>Pick. We cook. Delivered.</h1>
      </div>
    </section>
    <section class="section">
      <div class="wrap">
        <ol class="steps3" id="steps"><li class="skeleton">&nbsp;</li></ol>
      </div>
    </section>
    <section class="section section--cream">
      <div class="wrap">
        <div class="grid grid--2">
          <div class="card">
            <h2>Delivery</h2>
            <p id="delivery-rule"></p>
            <p id="delivery-area" class="muted small"></p>
          </div>
          <div class="card">
            <h2>The kitchen</h2>
            <p id="kitchen"></p>
            <p class="muted small">Every container is labelled with the dish, ingredients, allergens, the date made, a best-before date and an eat-by day. Scan the code on the label for reheat steps.</p>
          </div>
        </div>
      </div>
    </section>
    <section class="section">
      <div class="wrap">
        <span class="eyebrow">Eat-first order</span>
        <h2>What to eat first.</h2>
        <p class="lead" id="eat-first-intro"></p>
        <div class="grid grid--3" id="eat-first" style="margin-top:16px"></div>
        <div class="btn-row"><a class="btn btn--ghost" href="guides.html">Read the guides</a><a class="btn btn--ghost" href="menu.html">This month's menu</a></div>
      </div>
    </section>""", "how.js")

page("checkout.html", "Checkout", "Order FAMESA Ready in three steps.", """    <section class="section" style="padding-top:28px">
      <div class="wrap narrow">
        <ol class="progress" id="progress" aria-label="Checkout steps">
          <li data-step="1">1. Pick meals</li><li data-step="2">2. Address and delivery day</li><li data-step="3">3. Pay</li>
        </ol>
        <div id="msg" role="alert"></div>
        <div id="step"><p class="skeleton">&nbsp;</p></div>
      </div>
    </section>
    <div class="order-bar" id="pick-bar" hidden>
      <div class="wrap">
        <div class="count" id="pick-count" aria-live="polite"></div>
        <button class="btn" id="pick-next" type="button">Continue</button>
      </div>
    </div>""", "checkout.js", noindex=True)

page("account.html", "Your Account", "Your FAMESA Ready account: next delivery, meal picks and private dining credit.", """    <section class="section" style="padding-top:28px">
      <div class="wrap narrow">
        <div id="msg" role="alert"></div>
        <div id="account" class="stack"><p class="skeleton">&nbsp;</p></div>
      </div>
    </section>
    <div class="order-bar" id="pick-bar" hidden>
      <div class="wrap">
        <div class="count" id="pick-count" aria-live="polite"></div>
        <button class="btn" id="pick-save" type="button">Save picks</button>
      </div>
    </div>""", "account.js", noindex=True)

page("waitlist.html", "Waitlist", "Join the FAMESA Ready waitlist. We email you when a spot opens.", """    <section class="page-head">
      <div class="wrap narrow">
        <span class="eyebrow">Waitlist</span>
        <h1 id="wl-title">Join the waitlist.</h1>
        <p class="lead" id="wl-lead">We cook for a small number of Winnipeg homes each week. Leave your details and we will email you when a spot opens.</p>
      </div>
    </section>
    <section class="section">
      <div class="wrap narrow">
        <div id="msg" role="alert"></div>
        <form class="form card" id="wl-form" novalidate>
          <div class="field"><label for="wl-name">Name</label><input type="text" id="wl-name" autocomplete="name" required></div>
          <div class="field"><label for="wl-email">Email</label><input type="email" id="wl-email" autocomplete="email" required></div>
          <div class="field"><label for="wl-phone">Phone</label><input type="tel" id="wl-phone" autocomplete="tel"></div>
          <div class="field"><label for="wl-plan">Plan you are interested in</label><select id="wl-plan"><option value="">Not sure yet</option></select></div>
          <div class="hp-field" aria-hidden="true"><label for="wl-hp">Leave this field empty</label><input type="text" id="wl-hp" tabindex="-1" autocomplete="off"></div>
          <button class="btn btn--block" type="submit">Join the waitlist</button>
          <p class="small muted">We will email you a link to confirm your email address. We use your details only to tell you when a spot opens. <a href="privacy.html">Privacy</a></p>
        </form>
        <div id="wl-done" hidden></div>
      </div>
    </section>""", "waitlist.js")

page("guides.html", "Guides", "FAMESA Ready guides: reheat and storage, DIY meal prep, and your first week.", """    <section class="page-head">
      <div class="wrap">
        <span class="eyebrow">Guides</span>
        <h1>The guides.</h1>
        <p class="lead">Included with your order. Sent by email within 24 hours of payment and always available here and in your account.</p>
      </div>
    </section>
    <section class="section">
      <div class="wrap prose" id="guides"><p class="skeleton">&nbsp;</p></div>
    </section>""", "guides.js")

page("dish.html", "Dish details", "Ingredients, allergens and reheat steps for this FAMESA Ready dish.", """    <section class="section" style="padding-top:28px">
      <div class="wrap narrow" id="dish"><p class="skeleton">&nbsp;</p></div>
    </section>""", "dish.js", noindex=True)

page("privacy.html", "Privacy", "How FAMESA Ready handles your information.", """    <section class="page-head"><div class="wrap"><span class="eyebrow">Privacy</span><h1>Your information.</h1></div></section>
    <section class="section">
      <div class="wrap prose">
        <h2>What we collect</h2>
        <p>When you order or join the waitlist we collect what you enter: your name, email, phone number, Winnipeg delivery address, delivery notes, any allergies you tell us about, your meal picks and your order history.</p>
        <h2>How we use it</h2>
        <ul>
          <li>To cook, label and deliver your meals.</li>
          <li>To email you about your order: confirmations, your guides, order window reminders and delivery notices.</li>
          <li>To tell you when a waitlist spot opens. You join the waitlist only after you click the link in the confirmation email we send you.</li>
        </ul>
        <p>We do not sell your information.</p>
        <h2>Payments</h2>
        <p>Card payments are handled by our payment provider. Card numbers are never stored on this website.</p>
        <h2>Where it is kept</h2>
        <p>Your details are stored with our website and database providers, and are visible only to FAMESA Ready staff.</p>
        <h2>Your choices</h2>
        <p id="privacy-contact">To see, correct or delete your information, contact us.</p>
      </div>
    </section>""", "privacy.js")

page("404.html", "Page not found", "That page could not be found.", """    <section class="section">
      <div class="wrap narrow center">
        <span class="eyebrow">Page not found</span>
        <h1>That page is not here.</h1>
        <p class="lead" style="margin:0 auto">The link may be out of date.</p>
        <div class="btn-row" style="justify-content:center"><a class="btn" href="index.html">Go to the home page</a></div>
      </div>
    </section>""", None, noindex=True, base=True)
print("built", sorted(p.name for p in OUT.glob("*.html")))
