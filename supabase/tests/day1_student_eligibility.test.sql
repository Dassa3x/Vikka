begin;

-- Day 1 (03 Dec 2026) - Malsha: student eligibility for marketplace writes
-- (migration 20261203091000).
--
-- The rule: a confirmed student.cinec.edu email plus a registration number
-- saved through set_my_registration_no. Admins are exempt. Guests and
-- signed-in users keep their read access.

select plan(77);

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
  ('a7000000-0000-4000-8000-00000000000a', 'el.other@student.cinec.edu', now(), '{"full_name":"Other Student"}'::jsonb);

-- A registration number is given to everyone except the "no number yet"
-- student and the staff admin, so that each test isolates one condition.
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

-- ===== The exact domain (as superuser) =====
select is(public.is_student_email('el.ok@student.cinec.edu'), true, 'A student.cinec.edu address is a student address');
select is(public.is_student_email('El.Ok@Student.CINEC.edu'), true, 'The domain check is case-insensitive');
select is(public.is_student_email('el.personal@gmail.com'), false, 'A personal address is not a student address');
select is(public.is_student_email('el.lookalike@student.cinec.edu.lk'), false, 'A longer domain is rejected');
select is(public.is_student_email('el.lookalike@xstudent.cinec.edu'), false, 'A domain with a prefix is rejected');
select is(public.is_student_email('el.lookalike@sub.student.cinec.edu'), false, 'A sub-domain is rejected');
select is(public.is_student_email('el.ok@student.cinec.edu@evil.example'), false, 'A second @ is rejected');
select is(public.is_student_email(' el.ok@student.cinec.edu'), false, 'A leading space is rejected');
select is(public.is_student_email('student.cinec.edu'), false, 'A bare domain is rejected');
select is(public.is_student_email(null), false, 'A missing address is rejected');

-- ===== Account state (as superuser) =====
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000001'), true, 'Confirmed student address with a number: eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000002'), false, 'No registration number: not eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000003'), false, 'Unconfirmed address: not eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000004'), false, 'Personal address: not eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000005'), false, 'Lookalike domain one: not eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000006'), false, 'Lookalike domain two: not eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000007'), false, 'Lookalike domain three: not eligible');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000008'), false, 'Staff admin is not an eligible student');
select is(public.is_eligible_student('a7000000-0000-4000-8000-000000000009'), true, 'Student admin is an eligible student');
select is(public.is_eligible_student(null), false, 'No account: not eligible');

select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000001'), true, 'An eligible student may write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000002'), false, 'A student without a number may not write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000004'), false, 'A personal address may not write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000008'), true, 'The admin exception lets a staff admin write');
select is(public.has_marketplace_access('a7000000-0000-4000-8000-000000000009'), true, 'A student admin may write');

-- ===== Privileges =====
select ok(
  has_function_privilege('anon', 'public.is_student_email(text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.is_eligible_student(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.has_marketplace_access(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.require_marketplace_access(text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.has_marketplace_access(uuid)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.require_marketplace_access(text)', 'EXECUTE') = false,
  'Clients cannot call the eligibility checks directly'
);

select ok(
  has_function_privilege('authenticated', 'public.my_marketplace_eligibility()', 'EXECUTE')
  and has_function_privilege('anon', 'public.my_marketplace_eligibility()', 'EXECUTE') = false,
  'Only a signed-in user can read their own eligibility'
);

select ok(
  has_function_privilege('anon', 'public.approved_listing_seller_status(uuid[])', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.approved_listing_seller_status(uuid[])', 'EXECUTE'),
  'Everyone may read the seller status of approved listings'
);

-- ===== Eligible student: every write boundary is open =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility(),
  '{"eligible": true, "student_eligible": true, "demo_access": false, "demo_admin": false, "admin_exempt": false, "role": "buyer",
    "email": "el.ok@student.cinec.edu", "email_confirmed": true, "student_email": true,
    "registration_no_set": true}'::jsonb,
  'The eligible student sees their full state'
);

select lives_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, location, condition, status)
       values ('a7000000-0000-4000-8000-000000000001', 'New draft', (select id from public.categories where slug = 'electronics'),
               'sell', 900, 'Malabe', 'Good', 'draft')$sql$,
  'An eligible student can create a draft'
);

select lives_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, location, condition, status)
       values ('a7000000-0000-4000-8000-000000000001', 'Direct pending', (select id from public.categories where slug = 'electronics'),
               'sell', 900, 'Malabe', 'Good', 'pending')$sql$,
  'An eligible student can create a pending listing directly through the API'
);

select lives_ok(
  $sql$update public.listings set title = 'Eligible draft renamed'
       where id = 'b7000000-0000-4000-8000-000000000006'$sql$,
  'An eligible student can change their own listing'
);

select lives_ok(
  $sql$update public.listings set status = 'pending' where id = 'b7000000-0000-4000-8000-000000000006'$sql$,
  'An eligible student can submit a draft for review'
);

select lives_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b7000000-0000-4000-8000-000000000006',
               'a7000000-0000-4000-8000-000000000001/b7000000-0000-4000-8000-000000000006/second.jpg', 1)$sql$,
  'An eligible student can attach a photo'
);

select lives_ok(
  $sql$delete from public.listing_images
       where listing_id = 'b7000000-0000-4000-8000-000000000006' and sort_order = 1$sql$,
  'An eligible student can remove a photo'
);

select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a7000000-0000-4000-8000-000000000001/b7000000-0000-4000-8000-000000000006/front.jpg',
               'a7000000-0000-4000-8000-000000000001')$sql$,
  'An eligible student can upload a photo object'
);

select lives_ok(
  $sql$select public.submit_request('b7000000-0000-4000-8000-000000000001', null, null, 'Is it still available?')$sql$,
  'An eligible student can send a request'
);

-- ===== Student address without a registration number =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility(),
  '{"eligible": false, "student_eligible": false, "demo_access": false, "demo_admin": false, "admin_exempt": false, "role": "buyer",
    "email": "el.noreg@student.cinec.edu", "email_confirmed": true, "student_email": true,
    "registration_no_set": false}'::jsonb,
  'A student without a number sees what is missing'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000002', 'Sneaky draft', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing',
  'A direct API insert of a draft is refused'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, category_id, listing_type, price, location, condition, status)
       values ('a7000000-0000-4000-8000-000000000002', 'Sneaky pending', (select id from public.categories where slug = 'electronics'),
               'sell', 10, 'Malabe', 'Good', 'pending')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing',
  'A direct API insert that skips the draft step is refused'
);

select throws_ok(
  $sql$update public.listings set status = 'pending' where id = 'b7000000-0000-4000-8000-000000000002'$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can change a listing',
  'Submitting an existing draft is refused'
);

select throws_ok(
  $sql$update public.listings set title = 'Renamed' where id = 'b7000000-0000-4000-8000-000000000002'$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can change a listing',
  'Editing an existing draft is refused'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b7000000-0000-4000-8000-000000000002',
               'a7000000-0000-4000-8000-000000000002/b7000000-0000-4000-8000-000000000002/second.jpg', 1)$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can add or remove listing photos',
  'Attaching a photo row is refused'
);

select throws_ok(
  $sql$delete from public.listing_images where listing_id = 'b7000000-0000-4000-8000-000000000002'$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can add or remove listing photos',
  'Removing a photo row is refused'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a7000000-0000-4000-8000-000000000002/b7000000-0000-4000-8000-000000000002/second.jpg',
               'a7000000-0000-4000-8000-000000000002')$sql$,
  '42501',
  'Uploading a photo object is refused'
);

-- A delete that no policy allows simply matches no row.
do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a7000000-0000-4000-8000-000000000002/b7000000-0000-4000-8000-000000000002/front.jpg';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'Deleting a photo object is refused (0 rows deleted)'
);

select throws_ok(
  $sql$select public.submit_request('b7000000-0000-4000-8000-000000000001', null, null, 'please')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can send requests',
  'Sending a request is refused'
);

select throws_ok(
  $sql$select public.respond_to_request(
         (select id from public.requests where listing_id = 'b7000000-0000-4000-8000-000000000001' limit 1),
         'accepted', 'not my request')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can answer requests',
  'Answering a request is refused before ownership is even considered'
);

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests where listing_id = 'b7000000-0000-4000-8000-000000000001' limit 1))$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can cancel requests',
  'Cancelling a request is refused'
);

-- The protected flow is the way in: once the number is saved the account is eligible.
select is(
  public.set_my_registration_no('  test/elig/002 '),
  'TEST/ELIG/002',
  'A confirmed student address may save a registration number'
);

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'The account is eligible right after saving the number'
);

select lives_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000002', 'Now allowed', 'sell', 10, 'Malabe', 'draft')$sql$,
  'The same account can create a draft once the number is saved'
);

-- ===== Unconfirmed student address =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000003', 'Unconfirmed draft', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing',
  'An unconfirmed account cannot create a listing'
);

select throws_ok(
  $sql$select public.set_my_registration_no('TEST/ELIG/003')$sql$,
  '42501',
  'Confirm a student.cinec.edu email address before saving a registration number',
  'An unconfirmed account cannot claim a registration number'
);

select is(
  public.my_marketplace_eligibility() ->> 'email_confirmed',
  'false',
  'The unconfirmed account is told its address is not confirmed'
);

-- ===== Personal address (with a number on file) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000004', 'Personal draft', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing',
  'A personal address cannot create a listing even with a number on file'
);

select throws_ok(
  $sql$select public.set_my_registration_no('TEST/ELIG/004')$sql$,
  '42501',
  'Confirm a student.cinec.edu email address before saving a registration number',
  'A personal address cannot claim a registration number'
);

select is(
  public.my_marketplace_eligibility(),
  '{"eligible": false, "student_eligible": false, "demo_access": false, "demo_admin": false, "admin_exempt": false, "role": "buyer",
    "email": "el.personal@gmail.com", "email_confirmed": true, "student_email": false,
    "registration_no_set": true}'::jsonb,
  'The personal account is told its address is not a student address'
);

-- ===== Lookalike domain =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000005', 'Lookalike draft', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing',
  'A lookalike domain cannot create a listing'
);

-- ===== Staff admin: the trusted-role exception =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000008","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility(),
  '{"eligible": true, "student_eligible": false, "demo_access": false, "demo_admin": false, "admin_exempt": true, "role": "admin",
    "email": "el.admin@local.test", "email_confirmed": true, "student_email": false,
    "registration_no_set": false}'::jsonb,
  'The staff admin is eligible through the admin role, not through student status'
);

select lives_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000008', 'Admin draft', 'sell', 10, 'Malabe', 'draft')$sql$,
  'A staff admin can create a listing'
);

select lives_ok(
  $sql$select public.submit_request('b7000000-0000-4000-8000-000000000001', null, null, 'admin test')$sql$,
  'A staff admin can send a request'
);

select throws_ok(
  $sql$select public.set_my_registration_no('TEST/ELIG/008')$sql$,
  '42501',
  'Confirm a student.cinec.edu email address before saving a registration number',
  'The admin exception does not allow claiming a registration number'
);

-- ===== Student admin: moderation still works =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000009","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'admin_exempt',
  'false',
  'A student admin is eligible as a student, so the exemption is not used'
);

select lives_ok(
  $sql$select public.admin_approve_listing('b7000000-0000-4000-8000-000000000006')$sql$,
  'An admin can still approve a pending listing'
);

-- ===== Guest: reading stays open, writing stays closed =====
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select throws_ok(
  $sql$select public.my_marketplace_eligibility()$sql$,
  '42501',
  'A guest cannot read an eligibility state'
);

select is(
  (select count(*)::int from public.listings where status = 'approved'),
  3,
  'A guest still browses the approved listings'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000001', 'Guest listing', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'A guest cannot create a listing'
);

select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000001']::uuid[])),
  true,
  'The seller of an approved listing is shown as a confirmed student'
);

select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000005']::uuid[])),
  false,
  'A staff admin seller is not shown as a confirmed student'
);

select is(
  (select count(*)::int from public.approved_listing_seller_status(
     array['b7000000-0000-4000-8000-000000000001',
           'b7000000-0000-4000-8000-000000000005',
           'b7000000-0000-4000-8000-000000000002']::uuid[])),
  2,
  'The seller status is only returned for approved listings'
);

-- ===== Email change: the current confirmed address decides =====
reset role;

update auth.users set email = 'el.ok.personal@gmail.com'
where id = 'a7000000-0000-4000-8000-000000000001';

select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'false',
  'After a confirmed change to a personal address the account is not eligible'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000001', 'After the change', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing',
  'New writes are refused after the address changes'
);

select is(
  (select count(*)::int from public.listings where seller_id = 'a7000000-0000-4000-8000-000000000001'),
  3,
  'Listings the account already had are left untouched'
);

select is(
  (select count(*)::int from public.listing_images where listing_id = 'b7000000-0000-4000-8000-000000000006'),
  1,
  'Photos the account already had are left untouched'
);

reset role;

update auth.users set email = 'el.ok@student.cinec.edu'
where id = 'a7000000-0000-4000-8000-000000000001';

select set_config('request.jwt.claims', '{"sub":"a7000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'Changing back to a student address restores eligibility'
);

select lives_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('a7000000-0000-4000-8000-000000000001', 'Back to student', 'sell', 10, 'Malabe', 'draft')$sql$,
  'Writes are allowed again'
);

reset role;

select * from finish();

rollback;
