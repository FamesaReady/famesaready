-- Brandon is not served (decision of December 16, 2026). "excluded_prefixes" are refused whatever
-- the other lists say. Brandon's postal codes start R7A, R7B and R7C. Edit in Admin > Settings.
update settings
   set value = value || jsonb_build_object('excluded_prefixes', coalesce(value->'excluded_prefixes', '["R7A", "R7B", "R7C"]'::jsonb))
 where key = 'delivery';

create or replace function in_delivery_area(p_city text, p_postal text) returns boolean
language sql stable security definer set search_path = public as $$
  select lower(btrim(coalesce(p_city, ''))) = lower(d->>'city')
     and normalize_postal(p_postal) is not null
     and exists (select 1 from jsonb_array_elements_text(coalesce(d->'postal_prefixes', '[]'::jsonb) || coalesce(d->'nearby_prefixes', '[]'::jsonb)) pre
                 where btrim(pre) <> '' and normalize_postal(p_postal) like upper(btrim(pre)) || '%')
     and not exists (select 1 from jsonb_array_elements_text(coalesce(d->'excluded_prefixes', '[]'::jsonb)) ex
                 where btrim(ex) <> '' and normalize_postal(p_postal) like upper(btrim(ex)) || '%')
  from (select cfg('delivery') d) x
$$;
