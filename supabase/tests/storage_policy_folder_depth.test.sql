begin;

-- Day 1 (03 Dec 2026) - review follow-up (PR #16): the storage policies must
-- work with the hosted definition of storage.foldername / storage.filename
-- (migration 20261203093000).
--
-- storage.foldername(name) on a Supabase project returns the folders of the
-- key without the file name, so a sellerId/listingId/fileName key has two
-- folders. Migration 20261203091000 required three and matched nothing on a
-- hosted project. The local shim follows the hosted definition, so these
-- tests fail if either the policies or the shim count the file name again.

select plan(19);

-- ===== Fixture (as superuser) =====
-- Seller A is a confirmed student with a registration number. Seller B has no
-- registration number, so the eligibility rule refuses their writes.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a9000000-0000-4000-8000-00000000000a', 'depth.seller.a@student.cinec.edu', now(), '{"full_name":"Depth Seller A"}'::jsonb),
  ('a9000000-0000-4000-8000-00000000000b', 'depth.seller.b@student.cinec.edu', now(), '{"full_name":"Depth Seller B"}'::jsonb);

update public.profiles set registration_no = 'TEST/DEPTH/A'
where id = 'a9000000-0000-4000-8000-00000000000a';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, location, condition, status)
values
  ('b9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-00000000000a', 'Depth first', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'draft'),
  ('b9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-00000000000b', 'Depth second', (select id from public.categories where slug = 'electronics'), 'sell', 200, 'Malabe', 'Good', 'draft');

-- Objects that already exist, whatever the policies allow: a nested key in
-- A's folder and a key in B's folder.
insert into storage.objects (bucket_id, name, owner)
values
  ('listing-review', 'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/sub/front.jpg', 'a9000000-0000-4000-8000-00000000000a'),
  ('listing-review', 'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/second.jpg', 'a9000000-0000-4000-8000-00000000000a'),
  ('listing-review', 'a9000000-0000-4000-8000-00000000000b/b9000000-0000-4000-8000-000000000002/front.jpg', 'a9000000-0000-4000-8000-00000000000b');

-- ===== The helpers, as the hosted project defines them =====
select is(
  array_to_string(storage.foldername('seller/listing/photo.jpg'), '/'),
  'seller/listing',
  'foldername returns the folders without the file name'
);

select is(
  storage.filename('seller/listing/photo.jpg'),
  'photo.jpg',
  'filename returns the last element'
);

select is(
  cardinality(storage.foldername('seller/listing/photo.jpg')),
  2,
  'A sellerId/listingId/fileName key has two folders'
);

select is(
  cardinality(storage.foldername('seller/listing/sub/photo.jpg')),
  3,
  'A nested key has three folders'
);

select is(
  cardinality(storage.foldername('photo.jpg')),
  0,
  'A key without a folder has none'
);

select is(
  storage.filename('seller/listing/..'),
  '..',
  'The last element of a traversal key is ..'
);

-- ===== Seller A, eligible: upload =====
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/front.jpg',
               'a9000000-0000-4000-8000-00000000000a')$sql$,
  'An eligible seller can upload sellerId/listingId/fileName into their own listing folder'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/sub/other.jpg',
               'a9000000-0000-4000-8000-00000000000a')$sql$,
  '42501',
  'A nested key is refused'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/..',
               'a9000000-0000-4000-8000-00000000000a')$sql$,
  '42501',
  'A traversal key is refused'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000002/front.jpg',
               'a9000000-0000-4000-8000-00000000000a')$sql$,
  '42501',
  'A key that names another seller''s listing folder is refused'
);

-- ===== Seller A, eligible: delete =====
select lives_ok(
  $sql$delete from storage.objects
       where bucket_id = 'listing-review'
         and name = 'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/second.jpg'$sql$,
  'An eligible seller can delete a three-part key of their own listing folder'
);

select lives_ok(
  $sql$delete from storage.objects
       where bucket_id = 'listing-review'
         and name = 'a9000000-0000-4000-8000-00000000000b/b9000000-0000-4000-8000-000000000002/front.jpg'$sql$,
  'A delete that no policy allows runs without an error'
);

reset role;

select is(
  (select count(*)::int from storage.objects
   where name = 'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/second.jpg'),
  0,
  'The three-part key is gone'
);

select is(
  (select count(*)::int from storage.objects
   where name = 'a9000000-0000-4000-8000-00000000000a/b9000000-0000-4000-8000-000000000001/sub/front.jpg'),
  1,
  'The nested key was not deleted'
);

-- ===== Seller B, no registration number =====
-- Since migration 20261204190000 a confirmed address is all that is needed, so
-- this seller may write. The ownership and folder-depth rules still decide the
-- rest, and are asserted after the upload.
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-00000000000b/b9000000-0000-4000-8000-000000000002/other.jpg',
               'a9000000-0000-4000-8000-00000000000b')$sql$,
  'A confirmed seller may upload even without a registration number'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-0000000000aa/b9000000-0000-4000-8000-000000000002/other.jpg',
               'a9000000-0000-4000-8000-0000000000aa')$sql$,
  '42501',
  null,
  'The same seller still cannot upload into another seller''s folder'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a9000000-0000-4000-8000-00000000000b/b9000000-0000-4000-8000-000000000002/nested/x.jpg',
               'a9000000-0000-4000-8000-00000000000b')$sql$,
  '42501',
  null,
  'The same seller still cannot use a nested key'
);

select lives_ok(
  $sql$delete from storage.objects
       where bucket_id = 'listing-review'
         and name = 'a9000000-0000-4000-8000-00000000000b/b9000000-0000-4000-8000-000000000002/other.jpg'$sql$,
  'The seller can delete the object it just uploaded'
);

reset role;

select is(
  (select count(*)::int from storage.objects
   where name = 'a9000000-0000-4000-8000-00000000000b/b9000000-0000-4000-8000-000000000002/front.jpg'),
  1,
  'The pre-existing object of that seller is untouched'
);

select * from finish();

rollback;
