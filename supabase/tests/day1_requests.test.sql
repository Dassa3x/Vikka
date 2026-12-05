begin;

-- Day 1 - Minura: request submit, reads and owner decisions.

select plan(35);

-- ===== Fixture (as superuser) =====
-- Seller A and User B are confirmed students with a registration number, so
-- the student-eligibility rule (20261203091000) is not the reason for a
-- refusal. The admin has neither and is allowed by the admin exception.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a5000000-0000-4000-8000-00000000000a', 'req.seller.a@student.cinec.edu', now(), '{"full_name":"Seller A"}'::jsonb),
  ('a5000000-0000-4000-8000-00000000000b', 'req.user.b@student.cinec.edu', now(), '{"full_name":"User B"}'::jsonb),
  ('a5000000-0000-4000-8000-00000000000c', 'req.admin@local.test', now(), '{"full_name":"Admin C"}'::jsonb);

update public.profiles set registration_no = 'TEST/REQ/A'
where id = 'a5000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/REQ/B'
where id = 'a5000000-0000-4000-8000-00000000000b';

update public.user_roles set role = 'admin'
where user_id = 'a5000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
values
  ('b5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-00000000000a', 'A camera', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 750, 'day', 'CINEC Campus', 'Excellent', 'approved'),
  ('b5000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-00000000000a', 'A calculator', (select id from public.categories where slug = 'calculators'), 'sell', 4500, null, 'Malabe', 'Good', 'approved'),
  ('b5000000-0000-4000-8000-000000000003', 'a5000000-0000-4000-8000-00000000000a', 'A pending item', (select id from public.categories where slug = 'other'), 'sell', 100, null, 'Malabe', 'Good', 'pending');

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.submit_request(uuid,date,date,text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.respond_to_request(uuid,text,text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.cancel_request(uuid,text)', 'EXECUTE') = false,
  'A guest cannot execute the request functions'
);

select ok(
  has_table_privilege('authenticated', 'public.requests', 'INSERT') = false
  and has_table_privilege('authenticated', 'public.requests', 'UPDATE') = false
  and has_table_privilege('authenticated', 'public.requests', 'DELETE') = false,
  'Direct writes to the requests table are not granted'
);

select is(
  (select proargnames::text from pg_proc where oid = 'public.submit_request(uuid,date,date,text)'::regprocedure),
  '{p_listing_id,p_start_date,p_end_date,p_message}',
  'submit_request takes no owner id: the owner comes from the listing'
);

-- ===== Guest =====
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select throws_ok(
  $sql$select count(*) from public.requests$sql$,
  '42501',
  'A guest has no access to the requests table at all'
);

-- ===== User B sends a rental request =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a5000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 2,
         (now() at time zone 'Asia/Colombo')::date + 4,
         'Can I collect after lectures?'
       )$sql$,
  'User B sends a rental request for Seller A''s approved camera'
);

select is(
  (select status || '|' || request_type || '|' || (owner_id = 'a5000000-0000-4000-8000-00000000000a')::text
     from public.requests
     where listing_id = 'b5000000-0000-4000-8000-000000000001'),
  'pending|rent|true',
  'The request is pending, typed rent, and owned by the listing seller'
);

select is(
  (select count(*)::int from public.requests),
  1,
  'User B sees the request they sent'
);

select is(
  (select listing_title from public.request_details),
  'A camera',
  'The read view shows the listing title to the requester'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 2,
         (now() at time zone 'Asia/Colombo')::date + 4,
         'again'
       )$sql$,
  '23505',
  'A second pending request for the same listing is refused'
);

select throws_ok(
  $sql$select test_support.submit_request('b5000000-0000-4000-8000-000000000003', null, null, 'not approved yet')$sql$,
  '42501',
  'A request for a listing that is not approved is refused'
);

select throws_ok(
  $sql$select test_support.submit_request('b5000000-0000-4000-8000-000000000001', null, null, 'no dates')$sql$,
  '22023',
  'A rental request without dates is refused'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 4,
         (now() at time zone 'Asia/Colombo')::date + 2,
         'reversed'
       )$sql$,
  '22023',
  'A rental request whose return date is before pickup is refused'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date - 1,
         (now() at time zone 'Asia/Colombo')::date + 2,
         'past'
       )$sql$,
  '22023',
  'A rental request with a pickup date in the past is refused'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 1,
         (now() at time zone 'Asia/Colombo')::date + 20,
         'too long'
       )$sql$,
  '22023',
  'A rental request longer than 14 days is refused'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000002',
         (now() at time zone 'Asia/Colombo')::date + 1,
         (now() at time zone 'Asia/Colombo')::date + 2,
         'dates on a sale'
       )$sql$,
  '22023',
  'Dates on a non-rental request are refused'
);

select throws_ok(
  $sql$insert into public.requests (listing_id, requester_id, owner_id, request_type, status)
       values ('b5000000-0000-4000-8000-000000000002',
               'a5000000-0000-4000-8000-00000000000b',
               'a5000000-0000-4000-8000-00000000000b',
               'rent', 'accepted')$sql$,
  '42501',
  'A direct table insert (with a forged owner and status) is refused'
);

select lives_ok(
  $sql$select test_support.submit_request('b5000000-0000-4000-8000-000000000002', null, null, 'Is it still available?')$sql$,
  'User B sends a purchase request for the calculator'
);

-- ===== User B cannot answer their own request =====
select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000001'),
         'accepted', 'self accept'
       )$sql$,
  '42501',
  'The requester cannot accept their own request'
);

-- ===== Seller A receives and decides =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a5000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.requests),
  2,
  'Seller A sees both requests received'
);

select throws_ok(
  $sql$select test_support.submit_request('b5000000-0000-4000-8000-000000000001', null, null, 'own item')$sql$,
  '42501',
  'Seller A cannot request their own listing, with or without dates'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'b5000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 1,
         (now() at time zone 'Asia/Colombo')::date + 2,
         'own item'
       )$sql$,
  '42501',
  'Seller A cannot request their own listing'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000001'),
         'maybe', null
       )$sql$,
  '22023',
  'An unknown decision is refused'
);

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000001'),
         'accepted', 'Collect from the campus gate'
       )$sql$,
  'Seller A accepts the rental request'
);

select is(
  (select status || '|' || (decided_at is not null)::text || '|' || coalesce(decision_note, '')
     from public.requests
     where listing_id = 'b5000000-0000-4000-8000-000000000001'),
  'accepted|true|Collect from the campus gate',
  'The request is accepted with a decision time and note'
);

select is(
  (select (test_support.respond_to_request(
            (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000002'),
            'rejected', 'Sold already') ->> 'overlap_protected')),
  'true',
  'The response states that overlap protection is active (migration 20261203102000)'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000001'),
         'rejected', 'changed my mind'
       )$sql$,
  '22023',
  'A decided request cannot be decided again'
);

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000002')
       )$sql$,
  '22023',
  'The owner cannot cancel a pending request of the requester; they reject it'
);

-- ===== User B cancels a pending request =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a5000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('b5000000-0000-4000-8000-000000000002', null, null, 'Second try')$sql$,
  'After a rejection User B can request the calculator again'
);

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
          where listing_id = 'b5000000-0000-4000-8000-000000000002' and status = 'pending')
       )$sql$,
  'User B cancels their pending request'
);

select is(
  (select status || '|' || (decided_at is not null)::text
     from public.requests
     where listing_id = 'b5000000-0000-4000-8000-000000000002' and status = 'cancelled'),
  'cancelled|true',
  'The cancelled request is recorded with a decision time'
);

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000001')
       )$sql$,
  'The requester can cancel an accepted request before the handover is confirmed (20261203102000)'
);

select is(
  (select status || '|' || (cancelled_by = 'a5000000-0000-4000-8000-00000000000b')::text
     from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000001'),
  'cancelled|true',
  'The cancellation records who cancelled'
);

-- ===== Admin sees nothing =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a5000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.requests),
  0,
  'An admin who is neither requester nor owner cannot read the requests'
);

select is(
  (select count(*)::int from public.request_details),
  0,
  'The read view hides requests from unrelated users'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'b5000000-0000-4000-8000-000000000002' limit 1),
         'accepted', 'admin override'
       )$sql$,
  '42501',
  'An admin cannot accept a request they do not own'
);

reset role;

select * from finish();

rollback;
