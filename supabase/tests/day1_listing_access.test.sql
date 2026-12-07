begin;

-- Day 1 - Malsha + Dulakmi: who can read, create and change listings and photos.

select plan(29);

-- ===== Fixture (as superuser) =====
-- The two sellers are confirmed students with a registration number, so the
-- student-eligibility rule (20261203091000) is not the reason for a refusal.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a3000000-0000-4000-8000-00000000000a', 'seller.a@student.cinec.edu', now(), '{"full_name":"Seller A"}'::jsonb),
  ('a3000000-0000-4000-8000-00000000000b', 'seller.b@student.cinec.edu', now(), '{"full_name":"Seller B"}'::jsonb),
  ('a3000000-0000-4000-8000-00000000000c', 'admin.c@local.test', now(), '{"full_name":"Admin C"}'::jsonb);

update public.profiles set registration_no = 'TEST/ACCESS/A'
where id = 'a3000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/ACCESS/B'
where id = 'a3000000-0000-4000-8000-00000000000b';

update public.user_roles set role = 'admin'
where user_id = 'a3000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
values
  ('b3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a', 'A draft', (select id from public.categories where slug = 'electronics'), 'sell', 1000, null, 'Malabe', 'Good', 'draft'),
  ('b3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-00000000000a', 'A pending', (select id from public.categories where slug = 'electronics'), 'rent', 750, 'day', 'Malabe', 'Good', 'pending'),
  ('b3000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a', 'A approved', (select id from public.categories where slug = 'electronics'), 'donate', 0, null, 'Malabe', 'Good', 'pending');

update public.listings
set listing_fee_status = case when listing_type = 'donate' then 'donation' else 'legacy_exempt' end,
    listing_fee_policy_version = case when listing_type = 'donate' then 1 else 0 end
where id in ('b3000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000003');
insert into public.listing_fee_accounts (seller_id, reserved_listing_id, reserved_at)
values ('a3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-000000000002', now());

insert into public.listing_images (listing_id, storage_path, sort_order)
values
  ('b3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000001/draft.jpg', 0),
  ('b3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000002/pending.jpg', 0),
  ('b3000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000003/approved.jpg', 0);

-- Adding an image returns a listing to pending, so approval comes after the photos.
update public.listings set status = 'approved'
where id = 'b3000000-0000-4000-8000-000000000003';

insert into storage.objects (bucket_id, name, owner)
values
  ('listing-review', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000001/draft.jpg', 'a3000000-0000-4000-8000-00000000000a'),
  ('listing-review', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000002/pending.jpg', 'a3000000-0000-4000-8000-00000000000a'),
  ('listing-review', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000003/approved.jpg', 'a3000000-0000-4000-8000-00000000000a');

-- ===== Guest =====
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select is(
  (select count(*)::int from public.listings),
  1,
  'A guest sees only the approved listing'
);

select is(
  (select title from public.listings),
  'A approved',
  'The approved listing is the public one'
);

select throws_ok(
  $sql$select count(*) from public.listing_images$sql$,
  '42501',
  'A guest has no access to the image rows table'
);

select is(
  (select count(*)::int from storage.objects),
  0,
  'A guest cannot read any private photo object'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a3000000-0000-4000-8000-00000000000a', 'Guest listing', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'A guest cannot create a listing'
);

-- ===== Seller B (another logged-in student) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a3000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listings),
  1,
  'Another student also sees only the approved listing'
);

do $$
declare
  affected integer;
begin
  update public.listings set title = 'Hijacked'
  where id = 'b3000000-0000-4000-8000-000000000003';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'Another student cannot edit a listing they do not own (0 rows changed)'
);

do $$
declare
  affected integer;
begin
  delete from public.listings
  where id = 'b3000000-0000-4000-8000-000000000002';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'Another student cannot delete a pending listing they do not own (0 rows changed)'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a3000000-0000-4000-8000-00000000000a', 'Forged seller', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'A student cannot create a listing in another seller''s name'
);

select is(
  (select count(*)::int from public.listing_images),
  0,
  'Another student cannot read image rows of listings they do not own'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path)
       values ('b3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-00000000000b/b3000000-0000-4000-8000-000000000002/x.jpg')$sql$,
  '23514',
  'Photo path must be sellerId/listingId/fileName for the listing it belongs to',
  'Another student cannot attach their own path to a listing they do not own'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path)
       values ('b3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000002/x.jpg')$sql$,
  '42501',
  'Another student cannot add an image row to a listing they do not own, even with a well-formed path'
);

select throws_ok(
  $sql$-- Adding an image returns a listing to pending, so approval comes after the photos.
update public.listings set status = 'approved'
where id = 'b3000000-0000-4000-8000-000000000003';

insert into storage.objects (bucket_id, name, owner)
       values ('listing-review', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000002/x.jpg', 'a3000000-0000-4000-8000-00000000000b')$sql$,
  '42501',
  'Another student cannot upload a photo into a listing they do not own'
);

select is(
  (select count(*)::int from storage.objects),
  0,
  'Another student cannot read private photo objects of listings they do not own'
);

-- ===== Seller A (owner) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a3000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listings),
  3,
  'The owner sees draft, pending and approved listings'
);

select is(
  (select count(*)::int from public.listing_images),
  3,
  'The owner sees the image rows of their own listings'
);

select is(
  (select count(*)::int from storage.objects),
  3,
  'The owner can read their own photo objects'
);

select throws_ok(
  $sql$update public.listings set status = 'approved'
       where id = 'b3000000-0000-4000-8000-000000000002'$sql$,
  '42501',
  'An owner cannot approve their own listing'
);

select throws_ok(
  $sql$update public.listings set status = 'pending'
       where id = 'b3000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'Confirm the current listing fee before submitting for admin review',
  'An owner cannot bypass fee confirmation with a direct status update'
);

select lives_ok(
  $sql$select test_support.submit_listing_for_review('b3000000-0000-4000-8000-000000000001')$sql$,
  'An owner can submit their own draft through the fee-confirmation RPC'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000001/second.jpg', 1),
              ('b3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000001/third.jpg', 2),
              ('b3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-00000000000a/b3000000-0000-4000-8000-000000000001/fourth.jpg', 3)$sql$,
  'P0001',
  'A fourth image is rejected'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
       values ('a3000000-0000-4000-8000-00000000000a', 'No price', (select id from public.categories where slug = 'electronics'), 'rent', null, 'day', 'Malabe', 'Good', 'draft')$sql$,
  '23514',
  'A rent listing without a price is rejected'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
       values ('a3000000-0000-4000-8000-00000000000a', 'No period', (select id from public.categories where slug = 'electronics'), 'rent', 500, null, 'Malabe', 'Good', 'draft')$sql$,
  '23514',
  'A rent listing without a price period is rejected'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, location, condition, status)
       values ('a3000000-0000-4000-8000-00000000000a', 'Paid donation', (select id from public.categories where slug = 'electronics'), 'donate', 10, 'Malabe', 'Good', 'draft')$sql$,
  '23514',
  'A donation with a price is rejected'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, location, condition, status, guarantee_options)
       values ('a3000000-0000-4000-8000-00000000000a', 'Too many guarantees', (select id from public.categories where slug = 'electronics'), 'sell', 10, 'Malabe', 'Good', 'draft', array['a','b','c','d','e','f'])$sql$,
  '23514',
  'More than five guarantee options are rejected'
);

-- ===== Admin =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a3000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listings where status = 'pending'),
  2,
  'An admin sees the pending queue (own draft moved to pending above)'
);

select is(
  (select count(*)::int from public.listings where status = 'draft'),
  0,
  'An admin cannot read other users'' drafts'
);

select is(
  (select count(*)::int from public.listing_images),
  2,
  'An admin sees only image rows of pending listings'
);

select is(
  (select count(*)::int from storage.objects),
  2,
  'An admin can open only the photo objects of pending listings'
);

reset role;

select * from finish();

rollback;
