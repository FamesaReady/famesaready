-- FAMESA Ready: schema
-- Every table has row level security ON with no policies: the browser can never
-- read or write a table directly. All access goes through the functions in
-- 0002-0004, which enforce the business rules on the server.

create extension if not exists pgcrypto;

-- One editable source for offer text, prices, dates and guarantee wording.
create table settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

create table plans (
  slug                 text primary key,
  name                 text not null,
  meals_per_week       int  not null check (meals_per_week > 0),
  price_per_meal_cents int  not null check (price_per_meal_cents > 0),
  sort                 int  not null default 0,
  active               boolean not null default true
);

create table staff (
  email     text primary key check (email = lower(email)),
  name      text,
  added_at  timestamptz not null default now()
);

create table customers (
  id             uuid primary key default gen_random_uuid(),
  email          text not null unique check (email = lower(email)),
  name           text not null,
  phone          text not null,
  address_line1  text not null,
  unit           text,
  city           text not null,
  province       text not null default 'MB',
  postal_code    text not null,
  delivery_notes text,
  allergen_flags text[] not null default '{}',
  allergen_notes text,
  status         text not null default 'active' check (status in ('active','ended')),
  start_date     date,
  user_id        uuid,
  created_at     timestamptz not null default now()
);

create table subscriptions (
  id                    uuid primary key default gen_random_uuid(),
  customer_id           uuid not null references customers(id),
  plan_slug             text not null references plans(slug),
  is_founding           boolean not null default false,
  founding_number       int unique,
  price_lock            boolean not null default false,
  price_lock_until      date,
  locked_price_per_meal_cents int,
  free_delivery_until   date,
  status                text not null default 'active' check (status in ('active','ended')),
  start_date            date not null,
  gateway               text,
  gateway_customer_ref  text,
  gateway_subscription_ref text unique,
  created_at            timestamptz not null default now(),
  ended_at              timestamptz
);
create unique index subscriptions_one_active on subscriptions(customer_id) where status = 'active';

create table menus (
  month          date primary key check (extract(day from month) = 1),
  -- draft: staff only.  announced: dish names and descriptions are public, picking is not open yet.
  -- published: full details public, customers can pick (needs ingredients and allergens on every dish).
  status         text not null default 'draft' check (status in ('draft','announced','published')),
  champion_label text not null default 'Champion',
  published_at   timestamptz
);

create table dishes (
  id                uuid primary key default gen_random_uuid(),
  root_id           uuid not null,
  menu_month        date not null references menus(month) on delete cascade,
  slot              text not null check (slot in
                      ('champion','new_1','new_2','new_3',
                       'seasonal_vegan','seasonal_pasta','seasonal_land','seasonal_sea')),
  name              text not null default '',
  description       text not null default '',
  ingredients       text not null default '',
  allergens         text[] not null default '{}',
  allergens_declared boolean not null default false,
  calories          int,
  protein_g         numeric,
  carbs_g           numeric,
  fat_g             numeric,
  eat_first         text,
  reheat_steps      text not null default '',
  best_before_days  int check (best_before_days is null or best_before_days > 0),
  photo_url         text,
  portion_cap       int check (portion_cap is null or portion_cap >= 0),
  closed            boolean not null default false,
  unique (menu_month, slot)
);

-- A checkout is also the short hold on a spot. It never counts as a paid spot.
create table checkouts (
  id               uuid primary key default gen_random_uuid(),
  token            uuid not null unique default gen_random_uuid(),
  plan_slug        text not null references plans(slug),
  is_founding      boolean not null,
  contact          jsonb not null,
  email            text not null,
  picks            jsonb not null default '[]',
  first_delivery_date date not null,
  weeks            int not null,
  subtotal_cents   int not null,
  delivery_fee_cents int not null,
  total_cents      int not null,
  status           text not null default 'open'
                     check (status in ('open','paid','expired','cancelled','overflow')),
  hold_expires_at  timestamptz not null,
  gateway          text,
  gateway_ref      text,
  customer_id      uuid references customers(id),
  subscription_id  uuid references subscriptions(id),
  created_at       timestamptz not null default now(),
  paid_at          timestamptz
);
create index checkouts_open on checkouts(status, hold_expires_at);

create table payments (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid references customers(id),
  subscription_id uuid references subscriptions(id),
  checkout_id     uuid references checkouts(id),
  amount_cents    int not null,
  currency        text not null default 'CAD',
  status          text not null check (status in ('paid','failed','refunded','needs_refund')),
  gateway         text not null,
  gateway_ref     text,
  description     text,
  weeks_covered   int not null default 0,
  paid_at         timestamptz,
  recorded_by     text,
  created_at      timestamptz not null default now(),
  unique (gateway, gateway_ref)
);

create table orders (
  id                 uuid primary key default gen_random_uuid(),
  subscription_id    uuid not null references subscriptions(id),
  customer_id        uuid not null references customers(id),
  delivery_date      date not null,
  status             text not null default 'paid'
                       check (status in ('paid','out_for_delivery','delivered','cancelled')),
  meals_total        int not null,
  subtotal_cents     int not null,
  delivery_fee_cents int not null,
  total_cents        int not null,
  payment_id         uuid references payments(id),
  address            jsonb not null,
  picks_confirmed_at timestamptz,
  picks_source       text check (picks_source in ('customer','repeat','staff','default')),
  route_position     int,
  out_at             timestamptz,
  delivered_at       timestamptz,
  created_at         timestamptz not null default now(),
  unique (subscription_id, delivery_date)
);
create index orders_by_date on orders(delivery_date);

create table order_items (
  order_id  uuid not null references orders(id) on delete cascade,
  dish_id   uuid not null references dishes(id),
  quantity  int not null check (quantity > 0),
  primary key (order_id, dish_id)
);
create index order_items_dish on order_items(dish_id);

create table dish_ratings (
  order_id    uuid not null references orders(id) on delete cascade,
  dish_id     uuid not null references dishes(id),
  customer_id uuid not null references customers(id),
  rating      int not null check (rating between 1 and 5),
  created_at  timestamptz not null default now(),
  primary key (order_id, dish_id)
);

create table credits (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null unique references customers(id),
  amount_cents  int not null,
  status        text not null default 'locked'
                  check (status in ('locked','unlocked','redeemed','expired')),
  unlocked_at   timestamptz,
  expires_at    timestamptz,
  redeemed_at   timestamptz,
  redeemed_note text,
  created_at    timestamptz not null default now()
);

create table guarantee_claims (
  id                  uuid primary key default gen_random_uuid(),
  customer_id         uuid not null references customers(id),
  order_id            uuid references orders(id),
  dish_id             uuid references dishes(id),
  claim_date          date not null,
  reason              text,
  replacement_dish_id uuid references dishes(id),
  replacement_date    date,
  status              text not null default 'requested'
                        check (status in ('requested','honoured','declined')),
  handled_by          text,
  handled_at          timestamptz,
  created_at          timestamptz not null default now()
);

create table waitlist (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  email         text not null unique check (email = lower(email)),
  phone         text,
  plan_interest text,
  reason        text,
  status        text not null default 'waiting'
                  check (status in ('waiting','notified','converted','removed')),
  notified_at   timestamptz,
  created_at    timestamptz not null default now()
);

create table guides (
  slug       text primary key,
  title      text not null,
  summary    text not null default '',
  body       text not null default '',
  sort       int not null default 0,
  updated_at timestamptz not null default now()
);

create table email_outbox (
  id           uuid primary key default gen_random_uuid(),
  to_email     text not null,
  template     text not null,
  payload      jsonb not null default '{}',
  dedupe_key   text not null unique,
  status       text not null default 'pending' check (status in ('pending','sent','failed')),
  attempts     int not null default 0,
  last_error   text,
  send_after   timestamptz not null default now(),
  sent_at      timestamptz,
  provider_ref text,
  created_at   timestamptz not null default now()
);
create index email_outbox_pending on email_outbox(status, send_after);

create table audit_log (
  id          bigint generated always as identity primary key,
  actor       text,
  action      text not null,
  entity      text,
  entity_id   text,
  detail      jsonb,
  created_at  timestamptz not null default now()
);

create table rate_limits (
  key    text not null,
  bucket timestamptz not null,
  count  int not null default 0,
  primary key (key, bucket)
);

-- Lock every table down. Functions are the only way in.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
  end loop;
end $$;
