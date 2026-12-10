# Builder acceptance checklist: results

What "tested" means here: automated tests run on this build against a real PostgreSQL 16 database with the real database functions, and in a real browser (Chromium) at phone width (390 px) and desktop width (1280 px). Supabase's sign-in service and the card page were replaced by local stand-ins, and no live Supabase, Stripe, Resend or Netlify account was used. Items that need a live account or real hardware are marked.

| # | Checklist item | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Founding 24 checkout in 3 steps, exactly $640 | Passes locally | Browser test on a phone-size screen: offer page, Pick meals, Address and delivery day, Pay, then a paid confirmation showing "Total paid $640 CAD" and "Founding 24 member #1". The payment row in the database is 64000 cents. The whole run took about one second automated; the print's target is under three minutes for a person. |
| 2 | A spot counts only when it is paid; the 25th buyer gets the waitlist | Passes locally | An abandoned checkout leaves the count at 23 of 24 (the count is read in Admin: visitors are not shown how many spots are left, and cannot read it from the database either). With 24 paid, the offer page shows closed, checkout has no Founding 24 option and offers the waitlist. Database test: 25 buyers checking out at once, exactly 24 succeed. A payment arriving after the last spot is taken is flagged for refund, never given a spot. |
| 3 | Closes automatically at 24 paid or December 27, 2026 | Passes locally | Database tests for both. The date check uses Winnipeg time. No extension setting exists other than editing the deadline in Admin. |
| 4 | Totals correct | Passes locally | Essential $132 + $8 = $140. Weekly Ready $160 + $8 = $168. Lifestyle $216, free delivery. Founding 24 $640 with free delivery for the first month, then $168. Totals are computed in the database; values sent from a browser are ignored, and a payment for the wrong amount is refused. |
| 5 | Menu editor with 8 blank slots | Passes locally | A new month has 1 Champion slot, 3 New, 4 Seasonal (Vegan, Pasta, Land, Sea), all blank. Seasonal dishes carry over within a quarter. January 2027 is loaded with the eight supplied dishes. |
| 6 | Friday close gives a locked production sheet | Passes locally | After Friday 11:59 p.m. picks cannot be changed by customers. The production sheet shows portions per dish, totals and allergen flags, prints on one page and exports as CSV. |
| 7 | Run sheet in route order | Passes locally | Reorder stops, start the run, check off each drop, phone and notes on each stop, CSV export. Starting the run and checking off a stop queue the customer emails. |
| 8 | Immediate confirmation, guides within 24 hours | Passes locally, live send not tested | The confirmation screen appears as soon as payment is confirmed and the confirmation email is queued in the same step. The guides email is queued for ten minutes later. It is held while any guide has no text, and the three guides are currently empty. No real email has been sent yet. |
| 9 | Credit locked, with progress, unlock and 6-month expiry | Passes locally | Account shows "$250", a four-part bar and "1 of 4 weeks complete". After four weeks it shows "Unlocked", "Use it by July 27, 2027" and a booking button, and the credit-unlocked email is queued. It expires six months after unlocking. One per household. |
| 10 | One admin edit updates everything | Passes locally | Changing a price, the deadline or the guarantee text in Admin changes the offer page, checkout, account and emails. No page has a price, date or guarantee sentence written into it. |
| 11 | Labels print on the QL-800 at 62 mm | Layout passes locally, real print not tested | The label page produces a PDF with pages 62 mm wide, one label per page, with dish name, ingredients, Contains line, date made, best-before, eat-by, business name and contact, and a QR code to the dish page. It has not been printed on a Brother QL-800. Print one test label before the first cook day. |
| 12 | None of the removed wording anywhere | Passes | An automated scan of every site file, the email templates and the seeded text finds none of: fast win, first access, free dessert, first pick of the menu, pause or skip wording, anchor dishes, chef special, money-back, promo code, gift card, referral. |

## Also covered by tests

- Visitors cannot read any table, confirm their own payment, or call an admin function. Customers see only their own account.
- Out-of-area addresses are turned away when the postal code is entered, with a waitlist offer. The waitlist is double opt-in: a sign-up is stored as unconfirmed, a link is emailed, and only after the link is opened does the person get a position ("You are #1") and count on the list.
- Picks: exact count for the plan, live counter, portion caps close one dish only, saved allergies are flagged against picked dishes.
- One-tap "repeat my last week".
- A second payment on an already-paid order is flagged for refund.
- The seven groups of automated emails are each queued once, at the right time.
- Dashboard: Founding 24 spots left (shown here only, never on the public site), the week's orders, meals and revenue, retention at weeks 5, 8 and 12.
- Every page works at phone and desktop width with no sideways scrolling and no browser errors, with the same security headers Netlify will send.
- With `config.js` still empty, the uploaded folder works as a coming-soon site: offer, plans, menu and guides show; ordering and the waitlist form stay closed.

## Not yet tested, because it needs a live account or hardware

1. A real card payment through Stripe (test mode), including Stripe's confirmation call.
2. A real email sent through Resend.
3. Sign-in by emailed code on a real Supabase project.
4. A label printed on the Brother QL-800.
5. The site running on Netlify against a real Supabase project.

`docs/SETUP.md` section 8 is the one-time test run that covers all five.

## Test counts on this build

| Suite | Command | Result |
| --- | --- | --- |
| Database rules | `npm run test:db` | 28 passed, 0 failed |
| Customer site in a browser | `npm run test:e2e` | 14 passed, 0 failed |
| Admin area in a browser | `npm run test:admin` | 22 passed, 0 failed |
| Payment and email functions (offline) | `deno test _tests/` in `supabase/functions` | 28 passed, 0 failed |
| Banned wording scan | `npm run test:wording` | 30 files, 0 problems |

Admin buttons that exist but were not clicked by a test: Mark credit redeemed, Mark refunded, Unpublish menu, Save label settings, Decline claim. Dish photo upload was not tested (it needs Supabase Storage); the editor also accepts a pasted https image link. The print layouts of the production sheet and run sheet were written but not rendered to paper or PDF; only labels were.

