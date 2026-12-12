# FAMESA Ready platform

Winnipeg's premium everyday meals. Built to the FAMESA Ready Website Builder Print.

| Folder | What it is |
| --- | --- |
| `site/` | The website. Upload this folder to Netlify (drag and drop). Customer pages plus the staff area at `/admin/`. |
| `supabase/migrations/` | The database: tables, every business rule, the seeded offer and the January 2027 menu. Run in order, 0001 to 0011. |
| `supabase/functions/` | Four server functions: start a payment, receive the gateway's confirmation, send emails on schedule, and take waitlist sign-ups with email verification. |
| `tests/` | Database tests, browser tests for the customer site and the admin area, and the banned-wording check. |
| `tools/build_pages.py` | Regenerates the HTML page shells in `site/`. |
| `docs/` | `SETUP.md` (going live), `DECISIONS-FOR-ANTHONY.md` (open decisions), `ACCEPTANCE.md` (the 12-item checklist with evidence). |

How the pieces fit:

- The website is static files. It holds no prices, dates or offer wording. It reads them from the database, so one edit in Admin updates every page.
- Every rule that matters is enforced in the database, not the browser: totals, the 24-spot cap, the December 27 deadline, order windows, Winnipeg-only delivery, who may see what.
- A spot counts only when a payment is confirmed. An abandoned checkout never takes one.
- The payment gateway is one setting and one adapter file, so it can be swapped.

Start with `docs/SETUP.md`.
