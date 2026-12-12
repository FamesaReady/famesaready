-- A menu can be published with dish names alone (decision of December 12, 2026).
-- Ingredients, the allergen declaration and eat-first guidance are no longer required to publish.
-- Nothing is guessed: a dish without an allergen declaration makes no allergen statement, and the
-- site tells customers its allergens are not listed. Publishing returns the dishes that are still
-- missing details as "notes", so staff can see what customers will not be shown.

create or replace function admin_publish_menu(p_month date, p_publish boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare actor text := require_staff(); missing jsonb; notes jsonb;
begin
  if not exists (select 1 from menus where month = p_month) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_publish then
    select jsonb_agg(jsonb_build_object('slot', slot, 'missing', 'name') order by slot_order(slot))
      into missing from dishes where menu_month = p_month and name = '';
    if missing is not null then
      return jsonb_build_object('ok', false, 'error', 'incomplete', 'missing', missing);
    end if;
    select jsonb_agg(jsonb_build_object('slot', slot, 'name', name, 'missing',
        concat_ws(', ', case when ingredients = '' then 'ingredients' end,
                        case when not allergens_declared then 'allergen declaration' end,
                        case when eat_first is null then 'eat-first guidance' end))
        order by slot_order(slot))
      into notes from dishes
     where menu_month = p_month
       and (ingredients = '' or not allergens_declared or eat_first is null);
  end if;
  update menus set status = case when p_publish then 'published' else 'draft' end,
                   published_at = case when p_publish then now() end where month = p_month;
  perform audit(actor, case when p_publish then 'menu_published' else 'menu_unpublished' end,
                'menus', p_month::text,
                case when notes is not null then jsonb_build_object('published_without', notes) end);
  return jsonb_build_object('ok', true, 'notes', coalesce(notes, '[]'::jsonb));
end $$;
