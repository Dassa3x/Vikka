begin;

-- Day 1: the frozen campus category list is present after migrations.

select plan(5);

select is(
  (select count(*)::int from public.categories where is_active),
  9,
  'Nine active campus categories exist'
);

select ok(
  (select bool_and(exists (
    select 1 from public.categories c
    where c.slug = v.slug and c.is_active
  ))
   from unnest(array[
     'electronics', 'textbooks-notes', 'stationery-supplies', 'calculators',
     'cameras-accessories', 'hostel-essentials', 'clothing-accessories',
     'sports-equipment', 'other'
   ]) as v(slug)),
  'Every frozen slug is present and active'
);

select is(
  (select name from public.categories where slug = 'electronics'),
  'Electronics & Accessories',
  'Display name fixed by the 29 Oct migration is kept'
);

select ok(
  (select not is_active from public.categories where slug = 'furniture'),
  'Furniture stays hidden from the dropdown'
);

select is(
  (select count(*)::int from (
    select lower(name) from public.categories group by lower(name) having count(*) > 1
  ) as duplicates),
  0,
  'No duplicate category names'
);

select * from finish();

rollback;
