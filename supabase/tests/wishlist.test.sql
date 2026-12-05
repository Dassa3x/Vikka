begin;

-- Day 3 (03 Dec 2026) - wishlist (migration 20261203106000_wishlist.sql).

select plan(22);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('b1000000-0000-4000-8000-00000000000a', 'wish.owner@student.cinec.edu', now(), '{"full_name":"Wish Owner"}'::jsonb),
  ('b1000000-0000-4000-8000-00000000000b', 'wish.one@student.cinec.edu', now(), '{"full_name":"Wish One"}'::jsonb),
  ('b1000000-0000-4000-8000-00000000000c', 'wish.two@student.cinec.edu', now(), '{"full_name":"Wish Two"}'::jsonb);

update public.profiles set registration_no = 'TEST/WISH/A'
where id = 'b1000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/WISH/B'
where id = 'b1000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/WISH/C'
where id = 'b1000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status)
values
  ('c1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-00000000000a', 'Wish lamp', 'A lamp.', (select id from public.categories where slug = 'electronics'), 'sell', 1200, null, 'Malabe', 'Good', 'approved'),
  ('c1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-00000000000a', 'Wish camera', 'A camera.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 500, 'day', 'Malabe', 'Good', 'approved'),
  ('c1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-00000000000a', 'Wish draft', 'A draft.', (select id from public.categories where slug = 'electronics'), 'sell', 900, null, 'Malabe', 'Good', 'pending'),
  ('c1000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-00000000000b', 'Wish own lamp', 'My lamp.', (select id from public.categories where slug = 'electronics'), 'sell', 800, null, 'Malabe', 'Good', 'approved');

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.add_to_wishlist(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.remove_from_wishlist(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.list_my_wishlist()', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.add_to_wishlist(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.remove_from_wishlist(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_my_wishlist()', 'EXECUTE')
  and has_table_privilege('authenticated', 'public.wishlists', 'SELECT') = false,
  'Only a signed-in user can use the wishlist, and only through the functions'
);

-- ===== A guest =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select public.add_to_wishlist('c1000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'A guest cannot save a listing'
);

select throws_ok(
  $sql$select * from public.list_my_wishlist()$sql$,
  '42501',
  'A guest cannot read a wishlist'
);

-- ===== Student One =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.add_to_wishlist('c1000000-0000-4000-8000-000000000001') ->> 'saved'),
  'true',
  'A student saves a published listing'
);

select is(
  (select title || '|' || listing_status || '|' || listing_type
     from public.list_my_wishlist()),
  'Wish lamp|approved|sell'::text,
  'The student sees the listing they saved'
);

select lives_ok(
  $sql$select public.add_to_wishlist('c1000000-0000-4000-8000-000000000001')$sql$,
  'Saving the same listing again is not an error'
);

select throws_ok(
  $sql$select public.add_to_wishlist('c1000000-0000-4000-8000-000000000003')$sql$,
  '22023',
  'A listing that is not published cannot be saved'
);

select throws_ok(
  $sql$select public.add_to_wishlist('c1000000-0000-4000-8000-0000000000ff')$sql$,
  'P0002',
  'A listing that does not exist cannot be saved'
);

select lives_ok(
  $sql$select public.add_to_wishlist('c1000000-0000-4000-8000-000000000002')$sql$,
  'A second listing is saved'
);

-- ===== Student Two sees nothing of Student One =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.list_my_wishlist()),
  0,
  'Another student sees an empty wishlist'
);

select throws_ok(
  $sql$select count(*) from public.wishlists$sql$,
  '42501',
  'The wishlist table cannot be read directly'
);

-- Other users cannot remove the owner's saved rows, even knowing the listing ID.
select lives_ok($sql$select public.remove_from_wishlist('c1000000-0000-4000-8000-000000000001')$sql$, 'Removing another user saved ID is a scoped no-op');
select throws_ok($sql$delete from public.wishlists where user_id='b1000000-0000-4000-8000-00000000000b'$sql$, '42501', 'Direct cross-user deletion denied');
reset role;
update public.user_roles set role='admin' where user_id='b1000000-0000-4000-8000-00000000000c';
set local role authenticated;
select is((select count(*)::int from public.list_my_wishlist()),0,'Admin session cannot list another user wishlist');
select throws_ok($sql$select * from public.wishlists$sql$,'42501','Admin has no direct wishlist table access');
reset role;
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-00000000000b","role":"authenticated"}',true);
set local role authenticated;
select is((select count(*)::int from public.list_my_wishlist()),2,'Original user retains both saved items after session switch and unauthorized removal');

-- ===== The listing stops being published =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'c1000000-0000-4000-8000-000000000002'$sql$,
  'The owner deactivates a saved listing'
);

-- ===== Student One reads and removes =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int || '|' || string_agg(title || ':' || listing_status, ',' order by title)
     from public.list_my_wishlist()),
  '2|Wish camera:deactivated,Wish lamp:approved',
  'The wishlist shows both saved listings with their current status'
);

select is(
  (select public.remove_from_wishlist('c1000000-0000-4000-8000-000000000001') ->> 'saved'),
  'false',
  'A saved listing is removed'
);

select lives_ok(
  $sql$select public.remove_from_wishlist('c1000000-0000-4000-8000-000000000001')$sql$,
  'Removing a listing that is not saved is not an error'
);

select is(
  (select count(*)::int from public.list_my_wishlist()),
  1,
  'One listing remains'
);

-- ===== Deleting a listing removes it from every wishlist =====
reset role;
delete from public.listings where id = 'c1000000-0000-4000-8000-000000000002';

select is(
  (select count(*)::int from public.wishlists),
  0,
  'Deleting the listing removed the saved row'
);

select * from finish();

rollback;
