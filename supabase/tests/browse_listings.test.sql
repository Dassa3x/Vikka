begin;

-- Day 2 (03 Dec 2026) - discovery: search, filters, sorting and pagination
-- run on the server (migration 20261203101000, public.browse_listings).

select plan(40);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ab000000-0000-4000-8000-00000000000a', 'browse.seller.a@student.cinec.edu', now(), '{"full_name":"Browse Seller A"}'::jsonb),
  ('ab000000-0000-4000-8000-00000000000b', 'browse.seller.b@student.cinec.edu', now(), '{"full_name":"Browse Seller B"}'::jsonb);

update public.profiles set registration_no = 'TEST/BROWSE/A'
where id = 'ab000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/BROWSE/B'
where id = 'ab000000-0000-4000-8000-00000000000b';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, created_at)
values
  ('bb000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-00000000000a', 'Graphing calculator', 'Works perfectly, cover included.', (select id from public.categories where slug = 'electronics'), 'sell', 4500, null, 'Malabe', 'Good', 'approved', now() - interval '6 days'),
  ('bb000000-0000-4000-8000-000000000002', 'ab000000-0000-4000-8000-00000000000a', 'Camera tripod', 'Lightweight tripod for a phone or a camera.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 350, 'day', 'CINEC Campus', 'Like new', 'approved', now() - interval '5 days'),
  ('bb000000-0000-4000-8000-000000000003', 'ab000000-0000-4000-8000-00000000000a', 'Linear algebra notes', 'Handwritten lecture notes for the first semester.', (select id from public.categories where slug = 'textbooks-notes'), 'donate', 0, null, 'CINEC Hostel', 'Fair', 'approved', now() - interval '4 days'),
  ('bb000000-0000-4000-8000-000000000004', 'ab000000-0000-4000-8000-00000000000a', 'USB-C hub', 'Four ports, works with a laptop.', (select id from public.categories where slug = 'electronics'), 'exchange', null, null, 'Kaduwela', 'New', 'approved', now() - interval '3 days'),
  ('bb000000-0000-4000-8000-000000000005', 'ab000000-0000-4000-8000-00000000000a', 'Desk lamp', 'Warm light for a study desk.', (select id from public.categories where slug = 'hostel-essentials'), 'sell', 1200, null, 'Malabe', 'Good', 'approved', now() - interval '2 days'),
  ('bb000000-0000-4000-8000-000000000006', 'ab000000-0000-4000-8000-00000000000a', 'Badminton racket', 'Used for one semester, strings are tight.', (select id from public.categories where slug = 'sports-equipment'), 'sell', 2800, null, 'Battaramulla', 'Like new', 'approved', now() - interval '1 day'),
  ('bb000000-0000-4000-8000-000000000007', 'ab000000-0000-4000-8000-00000000000a', 'Pending item', 'Not public yet.', (select id from public.categories where slug = 'other'), 'sell', 100, null, 'Malabe', 'Good', 'pending', now()),
  ('bb000000-0000-4000-8000-000000000008', 'ab000000-0000-4000-8000-00000000000a', 'Deactivated item', 'Hidden by its owner.', (select id from public.categories where slug = 'other'), 'sell', 100, null, 'Malabe', 'Good', 'deactivated', now()),
  ('bb000000-0000-4000-8000-000000000009', 'ab000000-0000-4000-8000-00000000000b', 'Other seller item', 'Sold by another student.', (select id from public.categories where slug = 'other'), 'sell', 999, null, 'Malabe', 'Good', 'approved', now() - interval '12 hours');

-- ===== Guests =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select ok(
  has_function_privilege('anon', 'public.browse_listings(text,text,bigint,numeric,numeric,text[],text,integer,integer)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.browse_listings(text,text,bigint,numeric,numeric,text[],text,integer,integer)', 'EXECUTE'),
  'Guests and signed-in users may call browse_listings'
);

select is(
  (select count(*)::int from information_schema.parameters
    where specific_name = 'browse_listings'
      and parameter_name in ('rejection_reason', 'deactivated_at')),
  0,
  'The function returns no private column'
);

select is(
  (select count(*)::int || '|' || max(total_count)::text from public.browse_listings(p_limit => 60)),
  '7|7',
  'Only the seven approved listings are returned, with the total in every row'
);

select is(
  (select count(*)::int from public.browse_listings(p_limit => 60) where status <> 'approved'),
  0,
  'No pending or deactivated listing is in the result'
);

select is(
  (select count(*)::int from public.browse_listings(p_type => 'sell', p_limit => 60)),
  4,
  'Type filter: four sale listings'
);

select is(
  (select count(*)::int from public.browse_listings(p_type => 'rent', p_limit => 60)),
  1,
  'Type filter: one rental listing'
);

select is(
  (select count(*)::int from public.browse_listings(p_type => 'exchange', p_limit => 60)),
  1,
  'Type filter: one exchange listing'
);

select is(
  (select count(*)::int from public.browse_listings(p_type => 'donate', p_limit => 60)),
  1,
  'Type filter: one donation listing'
);

select is(
  (select count(*)::int from public.browse_listings(p_type => 'all', p_limit => 60)),
  7,
  'Type "all" does not filter'
);

select is(
  (select count(*)::int from public.browse_listings(
     p_category_id => (select id from public.categories where slug = 'electronics'), p_limit => 60)),
  2,
  'Category filter: two electronics listings'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'calculator', p_limit => 60)),
  'Graphing calculator',
  'Search matches a word of the title'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'CAMERA', p_limit => 60)),
  'Camera tripod',
  'Search ignores letter case'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'laptop', p_limit => 60)),
  'USB-C hub',
  'Search matches the description'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'electronics', p_limit => 60)),
  'Graphing calculator|USB-C hub',
  'Search matches the category name'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'malabe', p_limit => 60)),
  'Desk lamp|Graphing calculator|Other seller item',
  'Search matches the location'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'lecture notes', p_limit => 60)),
  'Linear algebra notes',
  'Every word of the search must appear'
);

select is(
  (select string_agg(title, '|' order by title) from public.browse_listings(p_search => 'notes lecture', p_limit => 60)),
  'Linear algebra notes',
  'The order of the words does not matter'
);

select is_empty(
  $sql$select id from public.browse_listings(p_search => '%', p_limit => 60)$sql$,
  'A percent sign is an ordinary character, not a wildcard'
);

select is_empty(
  $sql$select id from public.browse_listings(p_search => 'calc%', p_limit => 60)$sql$,
  'A search such as calc% matches nothing'
);

select is_empty(
  $sql$select id from public.browse_listings(p_search => 'zzzz', p_limit => 60)$sql$,
  'A search without a match returns no row'
);

select is(
  (select count(*)::int from public.browse_listings(p_min_price => 1000, p_limit => 60)),
  3,
  'Minimum price: three listings at or above 1000'
);

select is(
  (select count(*)::int from public.browse_listings(p_max_price => 1500, p_limit => 60)),
  4,
  'Maximum price: four priced listings at or below 1500'
);

select is(
  (select count(*)::int from public.browse_listings(p_min_price => 1000, p_max_price => 3000, p_limit => 60)),
  2,
  'Price range: two listings between 1000 and 3000'
);

select is(
  (select count(*)::int from public.browse_listings(p_max_price => 100000, p_limit => 60) where price is null),
  0,
  'A price filter excludes an exchange listing without an amount'
);

select is(
  (select count(*)::int from public.browse_listings(p_conditions => array['Good'], p_limit => 60)),
  3,
  'Condition filter: three listings in Good condition'
);

select is(
  (select count(*)::int from public.browse_listings(p_conditions => array['Good', 'Like new'], p_limit => 60)),
  5,
  'Condition filter: five listings in Good or Like new condition'
);

select is(
  (select string_agg(coalesce(price::int::text, 'none'), '|' order by rn)
     from (select price, row_number() over () as rn
             from public.browse_listings(p_sort => 'price_asc', p_limit => 3)) as first_three),
  '0|350|999',
  'Price low to high starts with the cheapest listings'
);

select is(
  (select string_agg(coalesce(price::int::text, 'none'), '|' order by rn)
     from (select price, row_number() over () as rn
             from public.browse_listings(p_sort => 'price_desc', p_limit => 3)) as first_three),
  '4500|2800|1200',
  'Price high to low starts with the most expensive listings'
);

select is(
  (select title from public.browse_listings(p_sort => 'title', p_limit => 1)),
  'Badminton racket',
  'Title order starts with the first title'
);

select is(
  (select title from public.browse_listings(p_limit => 1)),
  'Other seller item',
  'The default order is newest first'
);

select is(
  (select title from public.browse_listings(p_sort => 'oldest', p_limit => 1)),
  'Graphing calculator',
  'Oldest first starts with the earliest listing'
);

select is(
  (select string_agg(coalesce(price::int::text, 'none'), '|')
     from public.browse_listings(p_sort => 'price_asc', p_limit => 2, p_offset => 0)),
  '0|350',
  'First page of two'
);

select is(
  (select string_agg(coalesce(price::int::text, 'none'), '|') || '|' || max(total_count)::text
     from public.browse_listings(p_sort => 'price_asc', p_limit => 2, p_offset => 2)),
  '999|1200|7',
  'Second page continues the order and keeps the total'
);

select is(
  (select count(*)::int || '|' || count(distinct id)::int from (
     select id from public.browse_listings(p_limit => 4, p_offset => 0)
     union all
     select id from public.browse_listings(p_limit => 4, p_offset => 4)
   ) as pages),
  '7|7',
  'Two pages of four cover the seven listings without a duplicate'
);

select is(
  (select count(*)::int from public.browse_listings(p_limit => 0)),
  1,
  'A limit below one is raised to one row'
);

select is(
  (select count(*)::int from public.browse_listings(p_type => 'sell', p_conditions => array['Good'], p_max_price => 2000, p_limit => 60)),
  2,
  'Filters combine: two sale listings in Good condition up to 2000'
);

select throws_ok(
  $sql$select * from public.browse_listings(p_sort => 'random')$sql$,
  '22023',
  'An unknown sort order is refused'
);

select throws_ok(
  $sql$select * from public.browse_listings(p_min_price => -1)$sql$,
  '22023',
  'A negative minimum price is refused'
);

select throws_ok(
  $sql$select * from public.browse_listings(p_min_price => 200, p_max_price => 100)$sql$,
  '22023',
  'A maximum below the minimum is refused'
);

-- ===== The seller sees the same public set, not their own hidden listings =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ab000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int || '|' || count(*) filter (where status <> 'approved')::int
     from public.browse_listings(p_limit => 60)),
  '7|0',
  'A signed-in seller sees the seven approved listings and none of their hidden ones'
);

reset role;

select * from finish();

rollback;
