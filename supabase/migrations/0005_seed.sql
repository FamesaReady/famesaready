-- FAMESA Ready: decided facts from the Website Builder Print (sections 1-4).
-- These are the single editable source. Change them in Admin > Settings, not in page files.
-- Text may use placeholders such as {upfront}, {per_meal}, {deadline}; they are filled from
-- the plan prices and dates below so one edit updates every page, email and checkout.

insert into plans(slug, name, meals_per_week, price_per_meal_cents, sort) values
  ('essential',    'Essential',     6, 2200, 1),
  ('weekly-ready', 'Weekly Ready',  8, 2000, 2),
  ('lifestyle',    'Lifestyle',    12, 1800, 3);

insert into settings(key, value) values
('brand', '{
  "name": "FAMESA Ready",
  "positioning": "Winnipeg''s premium everyday meals.",
  "lines": ["Chef-curated weekly meals.", "More time for what matters."],
  "teaser": "Coming January 2027",
  "instagram": "famesa.ready",
  "support_email": "anthony@famesa.catering",
  "family_table_url": "",
  "kitchen": "Arlington Kitchen",
  "site_url": ""
}'),
('schedule', '{
  "timezone": "America/Winnipeg",
  "first_delivery_date": "2027-01-05",
  "delivery_isodow": 2,
  "open_days_before": 6,
  "open_time": "00:00:00",
  "close_days_before": 4,
  "close_time": "23:59:59"
}'),
('delivery', '{
  "fee_cents": 800,
  "free_over_cents": 20000,
  "city": "Winnipeg",
  "postal_prefixes": ["R2", "R3"],
  "nearby_prefixes": ["R"],
  "excluded_prefixes": ["R7A", "R7B", "R7C"]
}'),
('founding', '{
  "enabled": true,
  "name": "Founding 24",
  "headline": "Founding 24 - Your First Month, Handled.",
  "cap": 24,
  "plan_slug": "weekly-ready",
  "commitment_weeks": 4,
  "free_delivery_weeks": 4,
  "price_lock_months": 12,
  "deadline": "2026-12-27",
  "credit_cents": 25000,
  "credit_unlock_weeks": 4,
  "credit_expiry_months": 6,
  "credit_min_guests": 4,
  "terms": [
    {"label": "Who", "text": "The first {cap} recurring customers only. After that, the waitlist."},
    {"label": "Plan", "text": "{plan} only. {meals} meals a week, {week_price} a week, {per_meal} a meal."},
    {"label": "Commitment", "text": "{weeks} weeks, paid upfront: {upfront} in one payment."},
    {"label": "Price lock", "text": "{per_meal} a meal locked for {lock_months} months on {plan}, while you remain a continuous weekly subscriber."},
    {"label": "Delivery", "text": "Free delivery for your first month. After that, the standard {delivery_fee} delivery fee applies."},
    {"label": "Private dining credit", "text": "{credit} toward a FAMESA Family Table private dinner for {min_guests} or more guests. Unlocks after {weeks} paid weeks. One per household. Expires {expiry_months} months after it unlocks."},
    {"label": "Guides", "text": "Reheat & Storage Guide, DIY Meal Prep Guide and Your First Week Guide: included with your Founding 24, sent within 24 hours of payment."},
    {"label": "Deadline", "text": "Ends {deadline}, or when all {cap} spots are taken, whichever comes first."}
  ]
}'),
('guarantee', '{
  "title": "First Week Replacement Guarantee",
  "text": "If you do not like a meal in your first week, tell us - we replace it. If you decide in week one that FAMESA Ready is not for you, the weeks you have not used stay available to you as credit. In weeks 2-4, a disliked meal is replaced, not refunded."
}'),
('eat_first', '[
  {"key": "d1_2", "label": "Days 1-2", "text": "Seafood and salads", "last_day": 2},
  {"key": "d2_4", "label": "Days 2-4", "text": "Chicken", "last_day": 4},
  {"key": "d3_5", "label": "Days 3-5", "text": "Heartier dishes", "last_day": 5}
]'),
('allergens', '[
  {"key": "eggs", "label": "Eggs"}, {"key": "milk", "label": "Milk"},
  {"key": "mustard", "label": "Mustard"}, {"key": "peanuts", "label": "Peanuts"},
  {"key": "tree_nuts", "label": "Tree nuts"}, {"key": "sesame", "label": "Sesame"},
  {"key": "soy", "label": "Soy"}, {"key": "wheat", "label": "Wheat"},
  {"key": "gluten", "label": "Gluten"}, {"key": "fish", "label": "Fish"},
  {"key": "crustaceans", "label": "Crustaceans"}, {"key": "molluscs", "label": "Molluscs"},
  {"key": "sulphites", "label": "Sulphites"}
]'),
('payment', '{
  "gateway": "not_configured",
  "hold_minutes": 20,
  "manual_hold_hours": 24,
  "manual_instructions": ""
}'),
('capacity', '{"max_active_customers": 24}'),
('policies', '{"default_picks": "staff_review", "max_per_dish": null, "closing_reminder_hours": 12}'),
('label', '{"business_name": "FAMESA Ready", "contact": "anthony@famesa.catering", "width_mm": 62, "length_mm": 100}');

-- The three included guides. Bodies are blank until Anthony supplies the content.
insert into guides(slug, title, summary, sort) values
  ('reheat-storage', 'Reheat & Storage Guide', 'How to store and reheat every meal.', 1),
  ('diy-meal-prep',  'DIY Meal Prep Guide',    'The short version.', 2),
  ('first-week',     'Your First Week Guide',  'What to expect from your first delivery.', 3);

insert into staff(email, name) values ('anthony@famesa.catering', 'Anthony Carino');
