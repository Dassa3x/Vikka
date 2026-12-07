begin;

-- Signup profile fields remain compatible with legacy users, and private user
-- history is returned only by an admin-authorized RPC.
select plan(19);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ab000000-0000-4000-8000-000000000001', 'profile.target@example.test', now(),
   '{"full_name":"Profile Target","phone_number":"0712 345 678","birth_year":2002,"faculty_name":"Faculty of Computing","cinec_id_number":"CINEC-2026-001"}'::jsonb),
  ('ab000000-0000-4000-8000-000000000002', 'profile.seller@example.test', now(),
   '{"full_name":"History Seller"}'::jsonb),
  ('ab000000-0000-4000-8000-000000000003', 'profile.customer@example.test', now(),
   '{"full_name":"History Customer"}'::jsonb),
  ('ab000000-0000-4000-8000-000000000004', 'profile.admin@example.test', now(),
   '{"full_name":"History Admin"}'::jsonb),
  ('ab000000-0000-4000-8000-000000000005', 'profile.legacy@example.test', now(),
   '{"full_name":"Legacy Profile"}'::jsonb);

update public.user_roles set role = 'admin'
where user_id = 'ab000000-0000-4000-8000-000000000004';

select is(
  (select contact_phone from public.profiles where id = 'ab000000-0000-4000-8000-000000000001'),
  '+94712345678',
  'Signup phone is normalized using the existing +94 profile format'
);
select is(
  (select birth_year from public.profiles where id = 'ab000000-0000-4000-8000-000000000001'),
  2002,
  'Signup saves a birth year, not a full date of birth'
);
select is(
  (select faculty_name from public.profiles where id = 'ab000000-0000-4000-8000-000000000001'),
  'Faculty of Computing',
  'Signup saves the faculty name'
);
select is(
  (select cinec_id_number from public.profiles where id = 'ab000000-0000-4000-8000-000000000001'),
  'CINEC-2026-001',
  'Signup saves the CINEC ID number separately from registration_no'
);
select is(
  (select coalesce(contact_phone, 'null') || '|' || coalesce(birth_year::text, 'null') || '|' ||
          coalesce(faculty_name, 'null') || '|' || coalesce(cinec_id_number, 'null')
   from public.profiles where id = 'ab000000-0000-4000-8000-000000000005'),
  'null|null|null|null',
  'Legacy accounts remain valid with all new profile fields empty'
);

select throws_ok(
  $sql$insert into auth.users (id, email, raw_user_meta_data) values ('ab000000-0000-4000-8000-000000000006', 'bad-phone@example.test', '{"phone_number":"not a phone"}'::jsonb)$sql$,
  '22023',
  'Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678',
  'Signup rejects invalid phone formats before profile creation'
);
select throws_ok(
  $sql$insert into auth.users (id, email, raw_user_meta_data) values ('ab000000-0000-4000-8000-000000000007', 'future-year@example.test', jsonb_build_object('birth_year', (extract(year from current_date)::integer + 1)::text))$sql$,
  '22023',
  'Birth year must be between 1900 and the current year',
  'Signup rejects a future birth year'
);
select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'contact_phone', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'birth_year', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'faculty_name', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'cinec_id_number', 'UPDATE'),
  'No new profile field receives a direct authenticated UPDATE grant'
);
select ok(
  has_function_privilege('authenticated', 'public.admin_get_user_details(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_get_user_details(uuid)', 'EXECUTE'),
  'Only authenticated callers can reach the details RPC, which checks admin status'
);

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status)
values
  ('ac000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000002', 'Pending purchase book', 'A book with a pending buyer request.', (select id from public.categories where slug = 'textbooks-notes'), 'sell', 1500, null, 'CINEC Campus', 'Good', 'approved'),
  ('ac000000-0000-4000-8000-000000000002', 'ab000000-0000-4000-8000-000000000002', 'Completed calculator', 'A calculator with a completed sale.', (select id from public.categories where slug = 'electronics'), 'sell', 1200, null, 'CINEC Campus', 'Good', 'approved'),
  ('ac000000-0000-4000-8000-000000000003', 'ab000000-0000-4000-8000-000000000001', 'Target rental listing', 'A listing owned by the selected user.', (select id from public.categories where slug = 'electronics'), 'rent', 1000, 'day', 'CINEC Campus', 'Good', 'approved');
update public.listings
set listing_fee_status = 'legacy_exempt', listing_fee_policy_version = 0
where id in (
  'ac000000-0000-4000-8000-000000000001',
  'ac000000-0000-4000-8000-000000000002',
  'ac000000-0000-4000-8000-000000000003'
);

-- Seed one pending request from the selected user, one completed purchase, and
-- one incoming rental request. Bypass lifecycle triggers only for these fixed
-- historical fixtures; table constraints still validate the completed state.
set local session_replication_role = replica;
insert into public.requests (
  id, listing_id, requester_id, owner_id, request_type, status,
  created_at, updated_at, decided_at, listing_snapshot, agreed_terms,
  agreed_price, owner_handover_confirmed_at, requester_handover_confirmed_at,
  handed_over_at, completed_at
) values (
  'ad000000-0000-4000-8000-000000000001',
  'ac000000-0000-4000-8000-000000000001',
  'ab000000-0000-4000-8000-000000000001',
  'ab000000-0000-4000-8000-000000000002',
  'sell', 'pending', now() - interval '3 days', now() - interval '3 days', null,
  '{"terms":{"title":"Pending purchase book"}}'::jsonb, '{}'::jsonb,
  null, null, null, null, null
), (
  'ad000000-0000-4000-8000-000000000002',
  'ac000000-0000-4000-8000-000000000002',
  'ab000000-0000-4000-8000-000000000001',
  'ab000000-0000-4000-8000-000000000002',
  'sell', 'completed', now() - interval '2 days', now() - interval '1 day', now() - interval '2 days',
  '{"terms":{"title":"Completed calculator"}}'::jsonb,
  '{"title":"Completed calculator"}'::jsonb, 1200,
  now() - interval '1 day', now() - interval '1 day',
  now() - interval '1 day', now() - interval '1 day'
);
insert into public.requests (
  id, listing_id, requester_id, owner_id, request_type, status,
  start_date, end_date, created_at, updated_at, listing_snapshot
) values (
  'ad000000-0000-4000-8000-000000000003',
  'ac000000-0000-4000-8000-000000000003',
  'ab000000-0000-4000-8000-000000000003',
  'ab000000-0000-4000-8000-000000000001',
  'rent', 'pending', current_date + 3, current_date + 5,
  now() - interval '1 day', now() - interval '1 day',
  '{"terms":{"title":"Target rental listing"}}'::jsonb
);
set local session_replication_role = origin;

select set_config('request.jwt.claims', '{"sub":"ab000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select count(*)::integer from public.profiles where id = 'ab000000-0000-4000-8000-000000000001'),
  1,
  'An account can still read its own profile row'
);
select is(
  (select count(*)::integer from public.profiles where id = 'ab000000-0000-4000-8000-000000000002'),
  0,
  'Profile RLS still prevents reading another account''s private fields'
);
select throws_ok(
  $sql$select public.admin_get_user_details('ab000000-0000-4000-8000-000000000002')$sql$,
  '42501',
  'Only admins can review user profile and marketplace history',
  'A regular account cannot use the admin details RPC'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"ab000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'profile'->>'full_name') || '|' ||
  (public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'profile'->>'contact_phone') || '|' ||
  (public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'profile'->>'birth_year') || '|' ||
  (public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'profile'->>'faculty_name') || '|' ||
  (public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'profile'->>'cinec_id_number'),
  'Profile Target|+94712345678|2002|Faculty of Computing|CINEC-2026-001',
  'An admin receives organized account and private profile details for the selected user'
);
select is(
  jsonb_array_length(public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'listings'),
  1,
  'The admin details include listings created by the selected user'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'listings') as listing_rows(listing)
    where listing->>'title' = 'Target rental listing'
      and listing->>'listing_type' = 'rent'
      and listing->>'status' = 'approved'
      and listing->>'created_at' is not null
  ),
  'Listing history includes the item, type, status and date'
);
select is(
  jsonb_array_length(public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'requests'),
  3,
  'The admin details include sent and received requests plus completed activity'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'requests') as request_rows(request_row)
    where request_row->>'status' = 'pending'
      and request_row->>'direction' = 'sent'
      and request_row->>'listing_title' = 'Pending purchase book'
      and request_row->>'counterparty_name' = 'History Seller'
  ),
  'A pending purchase request identifies its item, status and seller counterparty'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'requests') as request_rows(request_row)
    where request_row->>'status' = 'completed'
      and request_row->>'direction' = 'sent'
      and request_row->>'listing_title' = 'Completed calculator'
      and request_row->>'counterparty_name' = 'History Seller'
      and (request_row->>'agreed_price')::numeric = 1200
      and request_row->>'completed_at' is not null
  ),
  'Only a stored completed status is reported as a completed purchase with its informational agreed amount and date'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.admin_get_user_details('ab000000-0000-4000-8000-000000000001')->'requests') as request_rows(request_row)
    where request_row->>'status' = 'pending'
      and request_row->>'direction' = 'received'
      and request_row->>'request_type' = 'rent'
      and request_row->>'counterparty_name' = 'History Customer'
      and request_row->>'start_date' is not null
      and request_row->>'end_date' is not null
  ),
  'Incoming rental requests show who requested, the rental dates and request status'
);
reset role;

select * from finish();
rollback;
