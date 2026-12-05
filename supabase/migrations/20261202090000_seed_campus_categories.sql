-- Day 1 (02 Dec 2026): Freeze the campus category list.
--
-- The base categories were inserted by hand on staging, so a fresh database
-- (and the local test server) had no categories at all. This migration is
-- idempotent:
--   * it inserts only categories that are missing by slug AND by name, so it
--     never duplicates what staging already has;
--   * it re-applies the three display names that 20261029150000 established;
--   * it keeps Furniture hidden from the dropdown.
-- It never deletes or deactivates a category that already exists.

begin;

insert into public.categories (name, slug, is_active, requires_condition)
select v.name, v.slug, v.is_active, true
from (
  values
    ('Electronics & Accessories', 'electronics', true),
    ('Books & Study Materials', 'textbooks-notes', true),
    ('Stationery & Art Supplies', 'stationery-supplies', true),
    ('Calculators', 'calculators', true),
    ('Cameras & Accessories', 'cameras-accessories', true),
    ('Hostel Essentials', 'hostel-essentials', true),
    ('Clothing & Accessories', 'clothing-accessories', true),
    ('Sports Equipment', 'sports-equipment', true),
    ('Other', 'other', true),
    ('Furniture', 'furniture', false)
) as v(name, slug, is_active)
where not exists (
  select 1
  from public.categories c
  where c.slug = v.slug
     or lower(c.name) = lower(v.name)
);

-- Display names fixed by 20261029150000_update_campus_categories.sql.
update public.categories set name = 'Electronics & Accessories'
where slug = 'electronics' and name <> 'Electronics & Accessories';

update public.categories set name = 'Books & Study Materials'
where slug = 'textbooks-notes' and name <> 'Books & Study Materials';

update public.categories set name = 'Stationery & Art Supplies'
where slug = 'stationery-supplies' and name <> 'Stationery & Art Supplies';

commit;
