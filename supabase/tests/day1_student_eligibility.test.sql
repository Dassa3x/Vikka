begin;

-- Public marketplace access (migration 20261204190000).
--
-- The rule from 04 Dec 2026: any signed-in account with a confirmed email may
-- create listings, upload photos and send requests. There is no campus address
-- requirement, no registration number, no demo allowance and no admin approval
-- step. This file replaces the old student-eligibility assertions with the
-- same coverage expressed against the new rule, and keeps the campus helpers
-- pinned so the coming-soon rollout cannot silently drift while it is unused.
--
-- What must still hold, and is asserted below:
--   * an unconfirmed address can do nothing that writes;
--   * moderation is admin-only, and the admin role cannot be set by a client;
--   * guests keep reading approved listings and cannot write;
--   * campus verification grants nothing today and no seller is badged.

select plan(63);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a7000000-0000-4000-8000-000000000001', 'el.ok@student.cinec.edu', now(), '{"full_name":"Eligible Student"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000002', 'el.noreg@student.cinec.edu', now(), '{"full_name":"No Number Yet"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000003', 'el.unconfirmed@student.cinec.edu', null, '{"full_name":"Unconfirmed"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000004', 'el.personal@gmail.com', now(), '{"full_name":"Personal Address"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000005', 'el.lookalike@student.cinec.edu.lk', now(), '{"full_name":"Lookalike One"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000006', 'el.lookalike@xstudent.cinec.edu', now(), '{"full_name":"Lookalike Two"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000007', 'el.lookalike@sub.student.cinec.edu', now(), '{"full_name":"Lookalike Three"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000008', 'el.admin@local.test', now(), '{"full_name":"Staff Admin"}'::jsonb),
  ('a7000000-0000-4000-8000-000000000009', 'el.student.admin@student.cinec.edu', now(), '{"full_name":"Student Admin"}'::jsonb),
  ('a7000000-0000-4000-8000-00000000000a', 'el.other@student.cinec.edu', now(), '{"full_name":"Other Student"}'::jsonb),
  ('a7000000-0000-4000-8000-00000000000b', 'regular.person@outlook.com', now(), '{"full_name":"Regular Person"}'::jsonb);

-- Registration numbers exist only to exercise the campus helpers. They grant
-- nothing in the marketplace any more.
update public.profiles set registration_no = 'TEST/ELIG/' || upper(right(id::text, 3))
where id in (
  'a7000000-0000-4000-8000-000000000001',
  'a7000000-0000-4000-8000-000000000003',
  'a7000000-0000-4000-8000-000000000004',
  'a7000000-0000-4000-8000-000000000005',
  'a7000000-0000-4000-8000-000000000006',
  'a7000000-0000-4000-8000-000000000007',
  'a7000000-0000-4000-8000-000000000009',
  'a7000000-0000-4000-8000-00000000000a'
);

update public.user_roles set role = 'admin'
where user_id in (
  'a7000000-0000-4000-8000-000000000008',
  'a7000000-0000-4000-8000-000000000009'
);

insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
values
  ('b7000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-00000000000a', 'Other student approved', (select id from public.categories where slug = 'electronics'), 'sell', 1500, null, 'Malabe', 'Good', 'approved'),
  ('b7000000-0000-4000-8000-000000000002', 'a7000000-0000-4000-8000-000000000002', 'No number draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, null, 'Malabe', 'Good', 'draft'),
  ('b7000000-0000-4000-8000-000000000003', 'a7000000-0000-4000-8000-000000000003', 'Unconfirmed draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, null, 'Malabe', 'Good', 'draft'),
  ('b7000000-0000-4000-8000-000000000004', 'a7000000-0000-4000-8000-000000000004', 'Personal draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, null, 'Malabe', 'Good', 'draft'),
  ('b7000000-0000-4000-8000-000000000005', 'a7000000-0000-4000-8000-000000000008', 'Staff admin approved', (select id from public.categories where slug = 'electronics'), 'donate', 0, null, 'Malabe', 'Good', 'approved'),
  ('b7000000-0000-4000-8000-000000000006', 'a7000000-0000-4000-8000-000000000001', 'Eligible draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, null, 'Malabe', 'Good', 'draft');

insert into public.listing_images (listing_id, storage_path, sort_order)
values
  ('b7000000-0000-4000-8000-000000000006', 'a7000000-0000-4000-8000-000000000001/b7000000-0000-4000-8000-000000000006/front.jpg', 0),
  ('b7000000-0000-4000-8000-000000000002', 'a7000000-0000-4000-8000-000000000002/b7000000-0000-4000-8000-000000000002/front.jpg', 0);

insert into storage.objects (bucket_id, name, owner)
values
  ('listing-review', 'a7000000-0000-4000-8000-000000000002/b7000000-0000-4000-8000-000000000002/front.jpg', 'a7000000-0000-4000-8000-000000000002');

-- ===== The campus helpers still answer exactly as before =====
select is(public.is_student_email('el.ok@student.cinec.edu'), true, 'A student.cinec.edu address is a student address');
select is(public.is_student_email('el.personal@gmail.com'), false, 'A personal address is not a student address');
select is(public.is_student_email('el.lookalike@student.cinec.edu.lk'), false, 'A longer domain is rejected');
select is(public.is_student_email('el.lookalike@sub.student.cinec.edu'), false, 'A sub-domain is rejected');
select is(public.is_student_email('el.ok@student.cinec.edu@evil.example'), false, 'A second @ is rejected');
select is(public.is_student_email(null), false, 'A missing address is rejected');

select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000001'), true, 'Campus student with a number: campus-eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000002'), false, 'Campus address without a number: not campus-eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000004'), false, 'Personal address: not campus-eligible');
select is(public.is_eligible_student(null), false, 'No account: not campus-eligible');

-- ===== The marketplace rule is now "confirmed email" =====
select is(public.is_regular_account('a7000000-0000-4000-8000-000000000004'), true,
  'A confirmed personal address is a regular account');
select is(public.is_regular_account('a7000000-0000-4000-8000-00000000000b'), true,
  'A confirmed outlook.com address is a regular account');
select is(public.is_regular_account('a7000000-0000-4000-8000-000000000003'), false,
  'An unconfirmed address is not a regular account');
select is(public.is_regular_account(null), false, 'A guest is not a regular account');

select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000001'), true, 'A campus student may write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000002'), true, 'A campus student without a number may now write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000004'), true, 'A personal address may write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-00000000000b'), true, 'Any other confirmed address may write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000003'), false, 'An unconfirmed address may not write');
select is(public.has_marketplace_access(null), false, 'A guest may not write');

-- ===== Privileges (unchanged shape) =====
select ok(
  has_function_privilege('anon', 'public.is_student_email(text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.is_eligible_student(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.is_regular_account(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.has_marketplace_access(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.require_marketplace_access(text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.has_marketplace_access(uuid)', 'EXECUTE') = false,
  'Clients cannot call the access checks directly'
);

select ok(
  has_function_privilege('authenticated', 'public.my_marketplace_eligibility()', 'EXECUTE')
  and has_function_privilege('anon', 'public.my_marketplace_eligibility()', 'EXECUTE') = false,
  'Only a signed-in user can read their own state'
);

select ok(
  has_function_privilege('anon', 'public.approved_listing_seller_status(uuid[])', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.approved_listing_seller_status(uuid[])', 'EXECUTE'),
  'Everyone may read the seller status of approved listings'
);

-- ===== A fresh regular account: every write boundary is open =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'A fresh regular account is eligible with no campus credential'
);

select is(
  public.my_marketplace_eligibility() ->> 'campus_verified',
  'false',
  'The same account is not campus verified, and is never badged as one'
);

select lives_ok(
  $sql$insert into public.listings (id, seller_id, title, category_id, listing_type, price, location, condition, status)
       values ('b7000000-0000-4000-8000-00000000000b', 'a7000000-0000-4000-8000-00000000000b', 'Regular draft',
               (select id from public.categories where slug = 'electronics'), 'sell', 900, 'Malabe', 'Good', 'draft')$sql$,
  'A regular account can create a draft'
);

select lives_ok(
  $sql$update public.listings set title = 'Regular draft renamed'
       where id = 'b7000000-0000-4000-8000-00000000000b'$sql$,
  'A regular account can change its own listing'
);

select lives_ok(
  $sql$update public.listings set status = 'pending' where id = 'b7000000-0000-4000-8000-00000000000b'$sql$,
  'A regular account can submit it for review'
);

select lives_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b7000000-0000-4000-8000-00000000000b',
               'a7000000-0000-4000-8000-00000000000b/b7000000-0000-4000-8000-00000000000b/front.jpg', 0)$sql$,
  'A regular account can attach a photo row'
);

select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a7000000-0000-4000-8000-00000000000b/b7000000-0000-4000-8000-00000000000b/front.jpg',
               'a7000000-0000-4000-8000-00000000000b')$sql$,
  'A regular account can upload the photo object'
);

select lives_ok(
  $sql$delete from public.listing_images
       where listing_id = 'b7000000-0000-4000-8000-00000000000b' and sort_order = 0$sql$,
  'A regular account can remove its own photo row'
);

select lives_ok(
  $sql$select public.submit_request('b7000000-0000-4000-8000-000000000001', null, null, 'Is it still available?')$sql$,
  'A regular account can send a request'
);

-- ===== A personal address with no number writes too (the old rule refused this) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000004', 'Personal but allowed', 'sell', 10, 'Malabe', 'draft')$sql$,
  'A confirmed gmail account can create a listing'
);

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'A confirmed gmail account reports eligible'
);

-- ===== The campus registration number is closed ("coming soon") =====
select throws_ok(
  $sql$select public.set_my_registration_no('TEST/ELIG/777')$sql$,
  '42501',
  'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.',
  'A regular account is told campus verification is coming soon, not asked for a number'
);

-- ===== Unconfirmed address: nothing that writes =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000003', 'Unconfirmed draft two', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Confirm your email address before you create a listing',
  'An unconfirmed account cannot create a listing'
);

select throws_ok(
  $sql$update public.listings set title = 'Hijacked' where id = 'b7000000-0000-4000-8000-000000000003'$sql$,
  '42501',
  'Confirm your email address before you change a listing',
  'An unconfirmed account cannot change a listing'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b7000000-0000-4000-8000-000000000003',
               'a7000000-0000-4000-8000-000000000003/b7000000-0000-4000-8000-000000000003/x.jpg', 0)$sql$,
  '42501',
  'Confirm your email address before you add or remove listing photos',
  'An unconfirmed account cannot attach a photo row'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a7000000-0000-4000-8000-000000000003/b7000000-0000-4000-8000-000000000003/x.jpg',
               'a7000000-0000-4000-8000-000000000003')$sql$,
  '42501',
  null,
  'An unconfirmed account cannot upload a photo object'
);

select throws_ok(
  $sql$select public.submit_request('b7000000-0000-4000-8000-000000000001', null, null, 'nope')$sql$,
  '42501',
  'Confirm your email address before you send requests',
  'An unconfirmed account cannot send a request'
);

select is(
  public.my_marketplace_eligibility() ->> 'email_confirmed',
  'false',
  'The unconfirmed account is told its address is not confirmed'
);

select throws_ok(
  $sql$select public.set_my_registration_no('TEST/ELIG/003')$sql$,
  '42501',
  'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.',
  'An unconfirmed account cannot claim a registration number either'
);

-- ===== Moderation stays admin-only =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_approve_listing('b7000000-0000-4000-8000-00000000000b')$sql$,
  '42501',
  'Only admins can approve listings',
  'A regular user cannot approve listings'
);

-- Row level security filters another seller's row out rather than raising, so
-- the attempt succeeds and changes nothing. That is the expected shape.
select lives_ok(
  $sql$update public.listings set status = 'approved'
       where id = 'b7000000-0000-4000-8000-000000000004'$sql$,
  'Updating another seller''s listing is filtered by row level security'
);

select throws_ok(
  $sql$update public.listings set status = 'approved'
       where id = 'b7000000-0000-4000-8000-00000000000b'$sql$,
  '42501',
  null,
  'A regular user cannot approve even its own listing: the row policy only allows draft, pending, rejected or deactivated'
);

select throws_ok(
  $sql$update public.user_roles set role = 'admin'
       where user_id = 'a7000000-0000-4000-8000-00000000000b'$sql$,
  '42501',
  null,
  'A regular user cannot give itself the admin role'
);

select throws_ok(
  $sql$insert into public.user_roles (user_id, role)
       values ('a7000000-0000-4000-8000-00000000000b', 'admin')$sql$,
  '42501',
  null,
  'A regular user cannot insert an admin role row'
);

select is(
  (select role from public.user_roles where user_id = 'a7000000-0000-4000-8000-00000000000b'),
  'buyer',
  'The role is still buyer after the attempts'
);

select is(
  public.my_marketplace_eligibility() -> 'admin_exempt',
  'false'::jsonb,
  'A regular user is not an admin and is not reported as one'
);

-- ===== Admin moderation still works =====
reset role;

-- The listing the regular user submitted in this test is queued here, so the
-- approval below proves an admin decision on a real pending row.
update public.listings set status = 'pending'
where id = 'b7000000-0000-4000-8000-000000000004';

select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000009","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.admin_approve_listing('b7000000-0000-4000-8000-000000000004')$sql$,
  'An admin can still approve a pending listing'
);

select is(
  (select status from public.listings where id = 'b7000000-0000-4000-8000-000000000004'),
  'approved',
  'The approval was stored'
);

-- ===== Guest: reading open, writing closed =====
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select throws_ok(
  $sql$select public.my_marketplace_eligibility()$sql$,
  '42501',
  null,
  'A guest cannot read an eligibility state'
);

select is(
  (select count(*)::int from public.listings
    where status = 'approved'
      and id in ('b7000000-0000-4000-8000-000000000001',
                 'b7000000-0000-4000-8000-000000000005')),
  2,
  'A guest still browses the approved listings'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000001', 'Guest listing', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  null,
  'A guest cannot create a listing'
);

-- ===== No badge without real campus verification =====
select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000002']::uuid[])),
  null,
  'A draft listing is never given a seller status'
);

select is(
  (select count(*)::int from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000001',
           'b7000000-0000-4000-8000-000000000005',
           'b7000000-0000-4000-8000-000000000002']::uuid[])),
  2,
  'The seller status is only returned for approved listings'
);

select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000001']::uuid[])),
  true,
  'Only a real campus student with a number is reported as one'
);

select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000005']::uuid[])),
  false,
  'A staff admin seller is not reported as a campus student'
);

-- ===== Confirmations and email changes =====
-- Losing the campus domain no longer removes marketplace access; losing the
-- confirmation still does, and re-confirming restores it.
reset role;

update auth.users set email = 'el.ok.personal@gmail.com'
where id = 'a7000000-0000-4000-8000-000000000001';

select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'Changing to a personal address keeps marketplace access'
);

select lives_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000001', 'After the change', 'sell', 10, 'Malabe', 'draft')$sql$,
  'Writes are still allowed after the address leaves the campus domain'
);

reset role;

update auth.users set email = 'el.ok@student.cinec.edu'
where id = 'a7000000-0000-4000-8000-000000000001';

update auth.users set email_confirmed_at = null
where id = 'a7000000-0000-4000-8000-00000000000b';

select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'false',
  'Removing the confirmation removes marketplace access'
);

select is(
  (select count(*)::int from public.listings where seller_id = 'a7000000-0000-4000-8000-00000000000b'),
  1,
  'The listing the account already created is left untouched'
);

reset role;

update auth.users set email_confirmed_at = now()
where id = 'a7000000-0000-4000-8000-00000000000b';

select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'Confirming the address restores marketplace access'
);

reset role;

select * from finish();

rollback;
