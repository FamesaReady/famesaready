# Decisions for Anthony

The Website Builder Print lists seven open decisions and says: ask, do not guess. Nothing below was guessed into customer-facing copy. Each one has a safe holding behaviour and a single place to change it.

## Open decisions from the print

| # | Decision | What the platform does until you decide | Where to set it |
| --- | --- | --- | --- |
| 1 | January dish names | **Supplied (Winter Menu carousel) and loaded.** The eight dishes are in the January 2027 slots and show on the public menu page. See "January menu: what is still needed" below. | Admin, Menu editor |
| 2 | Guarantee condition (the "4 meals / 48 hours" idea) | No condition is enforced or shown. Customers report a disliked meal from their account; you approve or decline each one in Admin. | Guarantee text: Admin, Settings. A hard limit would be a small build. |
| 3 | Unused weeks: credit or refund | The stored guarantee text says credit, exactly as written in the print. Nothing is refunded automatically; refunds are recorded by you. | Admin, Settings, Guarantee |
| 4 | Payment gateway | Checkout is closed. The site shows the offer and takes waitlist sign-ups. | Admin, Settings, Payment |
| 5 | Billing after the Founding four weeks | Nothing is charged automatically after week 4. The Dashboard lists each Founding member whose paid weeks are about to run out. You can add a paid week by hand. With Stripe the card is saved, but not charged. | Needs your decision, then a small build |
| 6 | Default picks if the Friday window closes with none made | `staff_review`: the order appears on the Dashboard as "no picks" and you set the picks in Admin. The alternative, `repeat_last_week`, is built and tested. | Admin, Settings, Policies |
| 7 | Nutrition Facts table | Not shown. Dishes can carry calories and macros if you enter them. Labels have no Nutrition Facts table. | Needs your decision |

## January menu: what is still needed

The eight dishes were loaded exactly as written on the carousel:

| Slot | Dish | Description |
| --- | --- | --- |
| New (first slot) | Red Wine Braised Beef | Pearl Onions, Carrots, Mushrooms with Herb Basmati Rice |
| New | Chicken & Gnocchi | with Tomato Cream |
| New | Vegetable Chicken Meatballs | Mashed Potatoes, Creamy Gravy |
| New | Pesto Penne | with Confit Grape Tomatoes, and Toasted Pinenuts |
| Seasonal, Vegan | Coconut Chickpea Curry | with Sweet Potato, Spinach and Herb Basmati Rice |
| Seasonal, Pasta | Macaroni with Lentil & Mushroom Ragu | Freshly Shaved Parmesan |
| Seasonal, Land | BBQ Pulled Pork | Mashed Potatoes and Roasted Winter Vegetables |
| Seasonal, Sea | Miso Salmon | with Sweet Potato Mash and Roasted Balsamic Brussels |

The menu is **announced**: names and descriptions are public, and customers can sign up. Meal picking opens when the menu is **published**.

**Decided December 12, 2026: the carousel text is enough to publish.** Publishing needs a name in every slot and nothing else. The details below were not on the carousel and were not guessed, so they stay blank until you enter them. A dish with no allergen declaration shows customers "Allergens: not listed for this dish. If you have a food allergy, ask us before you order." and shows no ingredient line. When you publish, Admin tells you how many dishes are in that state. Still worth adding in the Menu editor:

1. **Ingredients** (full list, for the menu page and the container label).
2. **Allergens.** Tick each priority allergen, or confirm there are none. The site makes no allergen statement about a dish until you do.
3. **Eat-first guidance.** Set from the print's rule where the rule is explicit: Miso Salmon is Days 1-2 (seafood); the two chicken dishes are Days 2-4. The other five are yours to set.
4. **Best-before days** (needed for labels). Optional: reheat steps, calories and macros, a photo.

**Which dish is the Chef's Pick?** The print says the January Champion slot is a "Chef's Pick" stand-in. The carousel lists four new dishes and does not name one. So all four show as "New Dish", and Red Wine Braised Beef sits in the first slot because it is listed first. To name a Chef's Pick, put that dish in the first slot and set the slot label to "Chef's Pick" in the Menu editor.

## Questions the print raised while building

1. **Does the 24 cap cover all plans, or only Founding 24?** The print says capacity is 24 founding customers (192 meals). Built as two settings: Founding 24 closes at 24 paid, and total active customers across all plans is also capped at 24. Spots left (shown in Admin only) is the lower of the two. If Essential and Lifestyle customers should be allowed on top of the 24, raise the second number in Admin, Settings, Capacity.
2. **What counts as Winnipeg?** Postal codes starting R2 or R3. Editable in Admin, Settings, Delivery.
3. **When exactly does the Friday window close?** Friday 11:59 p.m. Winnipeg time. It opens Wednesday 12:00 a.m.
4. **Tax.** No GST or PST is added anywhere. Prices are charged exactly as printed ($640, $140, $168, $216). Confirm the tax treatment with your accountant before taking payments.
5. **Public contact.** The footer shows anthony@famesa.catering. No phone number is published. Both editable in Admin, Settings, Brand.
6. **The FAMESA Ready logo.** Taken from the menu carousel PDF and used in the site header. That copy is small (about 440 pixels wide). Send the original logo file and it can be swapped in for a sharper result. The logo carries the line "Beyond Nutrition"; the site copy does not use that line anywhere else. The FAMESA Family Table logo appears only in the private dining credit section, labelled as a separate service.
7. **Family Table link.** The print allows one clearly labelled link once live. It is blank now; add the address in Admin, Settings, Brand and the link appears. Until then "Book a private dinner" opens an email to you.
8. **Guide text.** The three guides exist with titles and no body. They need your content.
9. **Allergen list.** Health Canada's priority allergens are offered as tick boxes. A dish makes no allergen statement until you declare its allergens; until then customers are told the allergens are not listed and to ask before ordering.
10. **Email sender.** Resend is wired in as the email provider. It is a suggestion; any provider can be swapped in one file.

## Built exactly as the print says

- Never built: pausing or skipping weeks, promo codes, referrals, gift cards, corporate checkout, delivery outside Winnipeg, GPS tracking, a native app.
- The 73 warm leads are not imported and are never emailed. The platform only emails people who bought or joined the waitlist themselves.
- "Coming January 2027" on public pages. Tuesday, January 5, 2027 appears only in checkout, confirmation, the account and Admin.
- No stock photos. Dish photos are optional and uploaded by you.
