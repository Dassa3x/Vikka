begin;

-- Day 2 (03 Dec 2026) - listing management: owner edits, resubmission,
-- deactivation and delete protection (migration 20261203100000).

select plan(39);

-- ===== Fixture (as superuser) =====
-- Seller A and User B are confirmed students with a registration number.
-- Seller C has none, so the eligibility rule refuses their writes.
-- The admin has neither and is allowed by the admin exception.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('aa000000-0000-4000-8000-00000000000a', 'manage.seller.a@student.cinec.edu', now(), '{"full_name":"Manage Seller A"}'::jsonb),
  ('aa000000-0000-4000-8000-00000000000b', 'manage.user.b@student.cinec.edu', now(), '{"full_name":"Manage User B"}'::jsonb),
  ('aa000000-0000-4000-8000-00000000000c', 'manage.admin@local.test', now(), '{"full_name":"Manage Admin"}'::jsonb),
  ('aa000000-0000-4000-8000-00000000000d', 'manage.seller.c@student.cinec.edu', now(), '{"full_name":"Manage Seller C"}'::jsonb);

update public.profiles set registration_no = 'TEST/MANAGE/A'
where id = 'aa000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/MANAGE/B'
where id = 'aa000000-0000-4000-8000-00000000000b';

update public.user_roles set role = 'admin'
where user_id = 'aa000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status, rejection_reason)
values
  ('ba000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-00000000000a', 'Manage draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, null, 'Malabe', 'Good', 'draft', null),
  ('ba000000-0000-4000-8000-000000000002', 'aa000000-0000-4000-8000-00000000000a', 'Manage published', (select id from public.categories where slug = 'electronics'), 'sell', 200, null, 'Malabe', 'Good', 'approved', null),
  ('ba000000-0000-4000-8000-000000000003', 'aa000000-0000-4000-8000-00000000000a', 'Manage in review', (select id from public.categories where slug = 'electronics'), 'sell', 300, null, 'Malabe', 'Good', 'pending', null),
  ('ba000000-0000-4000-8000-000000000004', 'aa000000-0000-4000-8000-00000000000a', 'Manage to reject', (select id from public.categories where slug = 'electronics'), 'sell', 400, null, 'Malabe', 'Good', 'pending', null),
  ('ba000000-0000-4000-8000-000000000005', 'aa000000-0000-4000-8000-00000000000a', 'Manage requested', (select id from public.categories where slug = 'electronics'), 'sell', 500, null, 'Malabe', 'Good', 'approved', null),
  ('ba000000-0000-4000-8000-000000000006', 'aa000000-0000-4000-8000-00000000000a', 'Manage unused draft', (select id from public.categories where slug = 'electronics'), 'sell', 600, null, 'Malabe', 'Good', 'draft', null),
  ('ba000000-0000-4000-8000-000000000007', 'aa000000-0000-4000-8000-00000000000a', 'Manage second published', (select id from public.categories where slug = 'electronics'), 'sell', 700, null, 'Malabe', 'Good', 'approved', null),
  ('ba000000-0000-4000-8000-000000000008', 'aa000000-0000-4000-8000-00000000000a', 'Manage to deactivate', (select id from public.categories where slug = 'electronics'), 'rent', 80, 'day', 'Malabe', 'Good', 'approved', null),
  ('ba000000-0000-4000-8000-000000000009', 'aa000000-0000-4000-8000-00000000000a', 'Manage already deactivated', (select id from public.categories where slug = 'electronics'), 'sell', 900, null, 'Malabe', 'Good', 'deactivated', null),
  ('ba000000-0000-4000-8000-00000000000a', 'aa000000-0000-4000-8000-00000000000c', 'Manage admin own', (select id from public.categories where slug = 'electronics'), 'sell', 1000, null, 'Malabe', 'Good', 'pending', null),
  ('ba000000-0000-4000-8000-00000000000b', 'aa000000-0000-4000-8000-00000000000d', 'Manage ineligible seller', (select id from public.categories where slug = 'electronics'), 'sell', 1100, null, 'Malabe', 'Good', 'draft', null);

-- Rows seeded in a pre-fee lifecycle state model listings already present at
-- rollout. Fee-version submissions below use the real quote-confirmation RPC.
update public.listings
set listing_fee_status = 'legacy_exempt', listing_fee_policy_version = 0
where id in (
  'ba000000-0000-4000-8000-000000000002',
  'ba000000-0000-4000-8000-000000000003',
  'ba000000-0000-4000-8000-000000000004',
  'ba000000-0000-4000-8000-000000000005',
  'ba000000-0000-4000-8000-000000000007',
  'ba000000-0000-4000-8000-000000000008',
  'ba000000-0000-4000-8000-000000000009',
  'ba000000-0000-4000-8000-00000000000a'
);

-- ===== Foreign keys protect history for every writer =====
select is(
  (select confdeltype from pg_constraint
    where conrelid = 'public.requests'::regclass and conname = 'requests_listing_id_fkey'),
  'r',
  'requests.listing_id is ON DELETE RESTRICT'
);

select ok(
  not exists (
    select 1 from pg_constraint
    where conrelid = 'public.listing_moderation_log'::regclass
      and conname = 'listing_moderation_log_listing_id_fkey'
  ),
  'The moderation log keeps historical listing UUIDs without blocking an audited delete'
);

-- ===== Admin: the rejection that the seller later corrects =====
reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.admin_reject_listing('ba000000-0000-4000-8000-000000000004', 'Add a clearer photo')$sql$,
  'An admin rejects a pending listing with a reason'
);

-- ===== Seller A: draft, submit, forbidden transitions =====
reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set title = 'Manage draft, edited' where id = 'ba000000-0000-4000-8000-000000000001'$sql$,
  'The owner edits an own draft'
);

select lives_ok(
  $sql$select test_support.submit_listing_for_review('ba000000-0000-4000-8000-000000000001')$sql$,
  'The owner confirms the fee and sends an own draft for review'
);

select throws_ok(
  $sql$update public.listings set status = 'approved' where id = 'ba000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'The owner cannot approve their own listing'
);

select throws_ok(
  $sql$update public.listings set status = 'rejected' where id = 'ba000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'The owner cannot reject their own listing'
);

select throws_ok(
  $sql$update public.listings set seller_id = 'aa000000-0000-4000-8000-00000000000b' where id = 'ba000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'The owner of a listing cannot be changed'
);

select throws_ok(
  $sql$update public.listings set status = 'draft' where id = 'ba000000-0000-4000-8000-000000000007'$sql$,
  '42501',
  'A published listing cannot go back to a draft'
);

-- ===== Seller A: an edit of a published listing returns it to review =====
select lives_ok(
  $sql$update public.listings set price = 250 where id = 'ba000000-0000-4000-8000-000000000002'$sql$,
  'The owner edits an own published listing'
);

select is(
  (select status from public.listings where id = 'ba000000-0000-4000-8000-000000000002'),
  'draft',
  'A published fee-basis edit returns to draft for fresh fee confirmation'
);

select lives_ok(
  $sql$select test_support.submit_listing_for_review('ba000000-0000-4000-8000-000000000002')$sql$,
  'The owner confirms the updated fee before sending the edited listing for review'
);

-- ===== Seller A: correct and resubmit a rejected listing =====
select lives_ok(
  $sql$update public.listings set description = 'Now with a clearer description of the item.' where id = 'ba000000-0000-4000-8000-000000000004'$sql$,
  'The owner corrects a rejected listing'
);

select lives_ok(
  $sql$select test_support.submit_listing_for_review('ba000000-0000-4000-8000-000000000004')$sql$,
  'The owner resubmits the corrected listing through the review RPC'
);

select is(
  (select status || '|' || coalesce(rejection_reason, 'none')
     from public.listings where id = 'ba000000-0000-4000-8000-000000000004'),
  'pending|none',
  'The resubmitted listing is pending and carries no rejection reason'
);

-- ===== Seller A: deactivate and reactivate =====
select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'ba000000-0000-4000-8000-000000000008'$sql$,
  'The owner deactivates an own published listing'
);

select is(
  (select status || '|' || (deactivated_at is not null)::text
     from public.listings where id = 'ba000000-0000-4000-8000-000000000008'),
  'deactivated|true',
  'The database records the deactivation time'
);

select is(
  (select count(*)::int from public.listings where id = 'ba000000-0000-4000-8000-000000000008'),
  1,
  'The owner still sees the deactivated listing'
);

select throws_ok(
  $sql$update public.listings set status = 'approved' where id = 'ba000000-0000-4000-8000-000000000009'$sql$,
  '42501',
  'A deactivated listing cannot be published directly by its owner'
);

select lives_ok(
  $sql$select test_support.submit_listing_for_review('ba000000-0000-4000-8000-000000000008')$sql$,
  'The owner reactivates the listing through the review RPC'
);

select is(
  (select status || '|' || (deactivated_at is null)::text
     from public.listings where id = 'ba000000-0000-4000-8000-000000000008'),
  'pending|true',
  'Reactivation clears the deactivation time'
);

-- ===== Photos on a deactivated listing =====
select lives_ok(
  $sql$insert into public.listing_images (listing_id, storage_path)
       values ('ba000000-0000-4000-8000-000000000009',
               'aa000000-0000-4000-8000-00000000000a/ba000000-0000-4000-8000-000000000009/front.jpg')$sql$,
  'The owner adds a photo to a deactivated listing'
);

select is(
  (select status from public.listings where id = 'ba000000-0000-4000-8000-000000000009'),
  'deactivated',
  'A photo change does not publish a deactivated listing'
);

select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'aa000000-0000-4000-8000-00000000000a/ba000000-0000-4000-8000-000000000009/front.jpg',
               'aa000000-0000-4000-8000-00000000000a')$sql$,
  'The storage policy allows an upload for a deactivated listing'
);

-- ===== Seller A: delete protection =====
select lives_ok(
  $sql$delete from public.listings where id = 'ba000000-0000-4000-8000-000000000006'$sql$,
  'An unused draft can be deleted by its owner'
);

select is(
  (select count(*)::int from public.listings where id = 'ba000000-0000-4000-8000-000000000006'),
  0,
  'The unused draft is gone'
);

-- ===== User B: cannot edit, cannot request a deactivated listing =====
reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set title = 'Taken over' where id = 'ba000000-0000-4000-8000-000000000001'$sql$,
  'Another student''s update statement runs but reaches no row of a listing they do not own'
);

reset role;

select is(
  (select title from public.listings where id = 'ba000000-0000-4000-8000-000000000001'),
  'Manage draft, edited',
  'The listing of another student is unchanged'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select test_support.submit_request('ba000000-0000-4000-8000-000000000009', null, null, 'Still available?')$sql$,
  '42501',
  'A deactivated listing cannot receive requests'
);

select lives_ok(
  $sql$select test_support.submit_request('ba000000-0000-4000-8000-000000000005', null, null, 'Is it available?')$sql$,
  'User B sends a request for a published listing'
);

-- ===== Guest: a deactivated listing is not public =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is(
  (select count(*)::int from public.listings where id = 'ba000000-0000-4000-8000-000000000009'),
  0,
  'A guest cannot see a deactivated listing'
);

-- ===== Seller A: a listing with a request cannot be deleted =====
reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'ba000000-0000-4000-8000-000000000005'$sql$,
  'The owner deactivates a published listing that has a request'
);

select lives_ok(
  $sql$delete from public.listings where id = 'ba000000-0000-4000-8000-000000000005'$sql$,
  'A direct DELETE is filtered when request history depends on the listing'
);

select is(
  (select count(*)::int from public.listings where id = 'ba000000-0000-4000-8000-000000000005'),
  1,
  'A listing with a request cannot be deleted, even after it was deactivated'
);

-- ===== Admin: moderation still works; own listing cannot be self-approved =====
reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.admin_approve_listing('ba000000-0000-4000-8000-000000000002')$sql$,
  'An admin still approves a pending listing'
);

select lives_ok(
  $sql$select public.admin_reject_listing('ba000000-0000-4000-8000-000000000003', 'Photo is blurry')$sql$,
  'An admin still rejects a pending listing with a reason'
);

select throws_ok(
  $sql$update public.listings set status = 'approved' where id = 'ba000000-0000-4000-8000-00000000000a'$sql$,
  '42501',
  'An admin cannot publish their own listing with a direct update'
);

-- ===== Seller A: a listing with moderation history cannot be deleted =====
reset role;
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$delete from public.listings where id = 'ba000000-0000-4000-8000-000000000003'$sql$,
  '23503',
  'A listing with moderation history cannot be deleted'
);

-- ===== Seller C: an ineligible account cannot edit =====
reset role;
update auth.users set email_confirmed_at=null where id='aa000000-0000-4000-8000-00000000000d';
select set_config('request.jwt.claims', '{"sub":"aa000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$update public.listings set title = 'Edited without registration number' where id = 'ba000000-0000-4000-8000-00000000000b'$sql$,
  '42501',
  'An account without email confirmation cannot edit its listing'
);

reset role;

select * from finish();

rollback;
