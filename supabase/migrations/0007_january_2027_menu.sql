-- FAMESA Ready: the January 2027 menu (Winter Menu), as supplied by Anthony.
-- Dish names and descriptions are exactly as written on the January menu carousel.
-- Not supplied yet, so left empty for the Menu editor: ingredients, allergens, best-before days,
-- reheat steps, calories. The menu is "announced" (names public). It cannot be published, and
-- customers cannot pick from it, until every dish has ingredients and an allergen declaration.
insert into menus(month, status, champion_label) values ('2027-01-01', 'announced', 'New Dish')
on conflict (month) do nothing;

with rows(slot, name, description, eat_first) as (values
  -- Four new dishes for January. With no earlier month there is no Champion yet, so the first
  -- slot holds the first of the four new dishes. Its label is set on the menu (champion_label).
  ('champion',       'Red Wine Braised Beef',                'Pearl Onions, Carrots, Mushrooms with Herb Basmati Rice', null),
  ('new_1',          'Chicken & Gnocchi',                    'with Tomato Cream',                                       'd2_4'),
  ('new_2',          'Vegetable Chicken Meatballs',          'Mashed Potatoes, Creamy Gravy',                           'd2_4'),
  ('new_3',          'Pesto Penne',                          'with Confit Grape Tomatoes, and Toasted Pinenuts',        null),
  -- Four seasonal dishes. They stay for the quarter.
  ('seasonal_vegan', 'Coconut Chickpea Curry',               'with Sweet Potato, Spinach and Herb Basmati Rice',        null),
  ('seasonal_pasta', 'Macaroni with Lentil & Mushroom Ragu', 'Freshly Shaved Parmesan',                                 null),
  ('seasonal_land',  'BBQ Pulled Pork',                      'Mashed Potatoes and Roasted Winter Vegetables',           null),
  ('seasonal_sea',   'Miso Salmon',                          'with Sweet Potato Mash and Roasted Balsamic Brussels',    'd1_2')
), ins as (
  select gen_random_uuid() as id, r.* from rows r
  where exists (select 1 from menus where month = '2027-01-01')
    and not exists (select 1 from dishes d where d.menu_month = '2027-01-01' and d.slot = r.slot)
)
insert into dishes(id, root_id, menu_month, slot, name, description, eat_first)
select id, id, '2027-01-01', slot, name, description, eat_first from ins;
