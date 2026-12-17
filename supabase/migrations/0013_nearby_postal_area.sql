-- Delivery area: all of Winnipeg plus up to 5 km outside the Perimeter Highway (December 16, 2026).
-- Decided by postal code only, with no address lookup. "postal_prefixes" are always inside the zone.
-- "nearby_prefixes" are the codes around the city: a customer with one of these is asked to confirm
-- the address is within 5 km outside the Perimeter, and the answer is written into the delivery notes
-- so staff can check it. Both lists are edited in Admin > Settings > Delivery fee and area.

update settings
   set value = value || jsonb_build_object('nearby_prefixes', coalesce(value->'nearby_prefixes', '["R0", "R1", "R4", "R5"]'::jsonb))
 where key = 'delivery';

create or replace function in_delivery_area(p_city text, p_postal text) returns boolean
language sql stable security definer set search_path = public as $$
  select lower(btrim(coalesce(p_city, ''))) = lower(d->>'city')
     and normalize_postal(p_postal) is not null
     and exists (select 1 from jsonb_array_elements_text(coalesce(d->'postal_prefixes', '[]'::jsonb) || coalesce(d->'nearby_prefixes', '[]'::jsonb)) pre
                 where btrim(pre) <> '' and normalize_postal(p_postal) like upper(btrim(pre)) || '%')
  from (select cfg('delivery') d) x
$$;
