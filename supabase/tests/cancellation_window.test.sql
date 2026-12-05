begin;

-- Regression tests for the cancellation rules decided on 03 Dec 2026:
--
--   * Option A: the first handover confirmation by either participant stops
--     cancellation for good, with a business-rule error (22023) and the
--     confirmation history preserved (the refused call writes nothing).
--   * The 24-hour window: an accepted request can be cancelled only while
--     now() < accepted_at + 24 hours. accepted_at is requests.decided_at,
--     written by now() inside respond_to_request; the browser clock is never
--     used. At exactly 24 hours cancellation is refused.
--   * A pending request is not affected by the window: the requester may
--     withdraw it at any time; the owner answers with accept or reject.
--   * The timestamp is trusted: a client cannot change decided_at.
--
-- now() is the transaction start time and the whole file runs in one
-- transaction, so the boundary cases are deterministic:
--   decided_at = now() - 23h59m59s  ->  deadline is 1 s ahead   -> allowed
--   decided_at = now() - 24h        ->  deadline is exactly now -> refused
--   decided_at = now() - 25h        ->  deadline passed         -> refused
--
-- These tests fail on the previous migrations (cancelling after the first
-- handover confirmation raised the raw requests_completion_fields violation
-- and an expired window was not checked at all) and pass on the new ones.

select plan(45);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ca000000-0000-4000-8000-00000000000a', 'window.owner@student.cinec.edu', now(), '{"full_name":"Window Owner"}'::jsonb),
  ('ca000000-0000-4000-8000-00000000000b', 'window.buyer@student.cinec.edu', now(), '{"full_name":"Window Buyer"}'::jsonb),
  ('ca000000-0000-4000-8000-00000000000c', 'window.third@student.cinec.edu', now(), '{"full_name":"Window Third"}'::jsonb),
  ('ca000000-0000-4000-8000-00000000000d', 'window.admin@local.test', now(), '{"full_name":"Window Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/WIN/A'
where id = 'ca000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/WIN/B'
where id = 'ca000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/WIN/C'
where id = 'ca000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options)
values
  ('cf000000-0000-4000-8000-000000000001', 'ca000000-0000-4000-8000-00000000000a', 'Window L1', 'Sell listing for the pending withdrawal.', (select id from public.categories where slug = 'electronics'), 'sell', 100, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000002', 'ca000000-0000-4000-8000-00000000000a', 'Window L2', 'Sell listing for the owner cancellation.', (select id from public.categories where slug = 'electronics'), 'sell', 110, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000003', 'ca000000-0000-4000-8000-00000000000a', 'Window L3', 'Sell listing just inside the window.', (select id from public.categories where slug = 'electronics'), 'sell', 120, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000004', 'ca000000-0000-4000-8000-00000000000a', 'Window L4', 'Sell listing exactly at the deadline.', (select id from public.categories where slug = 'electronics'), 'sell', 130, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000005', 'ca000000-0000-4000-8000-00000000000a', 'Window L5', 'Sell listing past the deadline.', (select id from public.categories where slug = 'electronics'), 'sell', 140, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000006', 'ca000000-0000-4000-8000-00000000000a', 'Window L6', 'Rental for the requester-first confirmation.', (select id from public.categories where slug = 'electronics'), 'rent', 500, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000007', 'ca000000-0000-4000-8000-00000000000a', 'Window L7', 'Rental for the owner-first confirmation.', (select id from public.categories where slug = 'electronics'), 'rent', 600, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000008', 'ca000000-0000-4000-8000-00000000000a', 'Window L8', 'Sell listing completed before the cancel.', (select id from public.categories where slug = 'electronics'), 'sell', 150, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000009', 'ca000000-0000-4000-8000-00000000000a', 'Window L9', 'Sell listing declined before the cancel.', (select id from public.categories where slug = 'electronics'), 'sell', 160, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('cf000000-0000-4000-8000-000000000010', 'ca000000-0000-4000-8000-00000000000a', 'Window L10', 'Sell listing for the timestamp and outsider checks.', (select id from public.categories where slug = 'electronics'), 'sell', 170, null, 'CINEC Campus', 'Good', 'approved', '{}');

-- ===== The window does not apply to a pending request =====

select is(
  (select has_function_privilege('anon', 'public.cancel_request(uuid,text)', 'EXECUTE')),
  false,
  'An anonymous caller cannot execute cancel_request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000001')$sql$,
  'User B sends a pending request for L1'
);

select is(
  (select status from public.requests
    where listing_id = 'cf000000-0000-4000-8000-000000000001'
      and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
  'pending',
  'The L1 request is pending'
);

-- The requester withdraws it; no window applies to a pending request.
select is(
  (select public.cancel_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000001'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
     'Changed my mind'
   ) ->> 'status'),
  'cancelled',
  'The requester withdraws a pending request at any time'
);

select is(
  (select public.cancel_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000001'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'cancelled',
  'The authorised repeat returns the current state'
);

-- ===== An accepted request: the server-side acceptance timestamp =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000002')$sql$,
  'User B sends a request for L2'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000002'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
     'accepted', null
   ) ->> 'status'),
  'accepted',
  'The owner accepts L2'
);

-- decided_at is written by now() inside the function: the trusted timestamp.
select is(
  (select decided_at >= now() - interval '1 minute'
     from public.requests
     where listing_id = 'cf000000-0000-4000-8000-000000000002'
       and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
  true,
  'The acceptance timestamp is the server time of the decision'
);

-- The owner cancels inside the window: either participant may.
select is(
  (select public.cancel_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000002'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
     null
   ) ->> 'status'),
  'cancelled',
  'The owner cancels an accepted request inside the 24-hour window'
);

-- ===== 23:59:59 into the window: still allowed =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000003')$sql$,
  'User B sends a request for L3'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000003'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L3'
);

reset role;
set local session_replication_role = replica;
update public.requests
set decided_at = now() - interval '23 hours 59 minutes 59 seconds'
where listing_id = 'cf000000-0000-4000-8000-000000000003';
set local session_replication_role = origin;

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.cancel_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000003'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'cancelled',
  'Cancellation one second before the deadline succeeds'
);

-- ===== Exactly 24 hours: refused for both participants =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000004')$sql$,
  'User B sends a request for L4'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000004'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L4'
);

reset role;
set local session_replication_role = replica;
update public.requests
set decided_at = now() - interval '24 hours'
where listing_id = 'cf000000-0000-4000-8000-000000000004';
set local session_replication_role = origin;

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000004'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  '24-hour cancellation window ended on.*Sri Lanka time',
  'At exactly 24 hours the requester is refused with the deadline in Sri Lanka time'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000004'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  '24-hour cancellation window ended on',
  'The owner is refused at exactly 24 hours as well'
);

select is(
  (select status from public.requests
    where listing_id = 'cf000000-0000-4000-8000-000000000004'),
  'accepted',
  'The refused cancellations left the request accepted'
);

-- ===== 25 hours: refused =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000005')$sql$,
  'User B sends a request for L5'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000005'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L5'
);

reset role;
set local session_replication_role = replica;
update public.requests
set decided_at = now() - interval '25 hours'
where listing_id = 'cf000000-0000-4000-8000-000000000005';
set local session_replication_role = origin;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000005'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  '24-hour cancellation window ended on',
  'Past the deadline the owner is refused too'
);

-- ===== Option A: the first handover confirmation stops cancellation =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'cf000000-0000-4000-8000-000000000006',
         (now() at time zone 'Asia/Colombo')::date + 5,
         (now() at time zone 'Asia/Colombo')::date + 7
       )$sql$,
  'User B rents L6'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000006'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
     'accepted', null
   ) ->> 'status'),
  'accepted',
  'The owner accepts L6'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000006'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'accepted',
  'The requester confirms the handover first; the status stays accepted'
);

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000006'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'The handover has already started',
  'The requester cannot cancel after the first confirmation'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000006'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'The handover has already started',
  'The owner cannot cancel after the first confirmation either'
);

-- The refusal wrote nothing: the confirmation and the audit history are
-- exactly as they were.
select is(
  (select status || '/' || (requester_handover_confirmed_at is not null)::text || '/' || (owner_handover_confirmed_at is null)::text || '/' || (cancelled_at is null)::text
     from public.requests
     where listing_id = 'cf000000-0000-4000-8000-000000000006'),
  'accepted/true/true/true',
  'The refused cancellations preserved the confirmation and the history'
);

-- Owner confirms first on L7: the same rule, both participants refused.
reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'cf000000-0000-4000-8000-000000000007',
         (now() at time zone 'Asia/Colombo')::date + 5,
         (now() at time zone 'Asia/Colombo')::date + 7
       )$sql$,
  'User B rents L7'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000007'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L7'
);

select is(
  (select public.confirm_handover(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000007'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'accepted',
  'The owner confirms the handover of L7 first'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000007'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'The handover has already started',
  'The requester cannot cancel after the owner confirmed the handover'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000007'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'The handover has already started',
  'The owner cannot cancel after their own confirmation'
);

-- ===== A completed transaction can no longer be cancelled =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000008')$sql$,
  'User B sends a request for L8'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000008'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L8'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.confirm_handover(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000008'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  'The buyer confirms the handover of L8'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000008'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'completed',
  'L8 is completed when both confirmed'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000008'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'The handover has already started',
  'A completed transaction cannot be cancelled'
);

-- ===== A declined request cannot be cancelled =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000009')$sql$,
  'User B sends a request for L9'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
     (select id from public.requests
       where listing_id = 'cf000000-0000-4000-8000-000000000009'
         and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
     'rejected', 'Not this semester'
   ) ->> 'status'),
  'rejected',
  'The owner declines L9'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000009'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'A declined request cannot be cancelled',
  'The requester cannot cancel a declined request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000009'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'A declined request cannot be cancelled',
  'The owner cannot cancel a declined request either'
);

-- ===== The timestamp is trusted and the outsider stays out =====

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('cf000000-0000-4000-8000-000000000010')$sql$,
  'User B sends a request for L10'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'cf000000-0000-4000-8000-000000000010'
             and requester_id = 'ca000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L10'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$update public.requests
       set decided_at = now() - interval '48 hours'
       where listing_id = 'cf000000-0000-4000-8000-000000000010'$sql$,
  '42501',
  'permission denied',
  'A client cannot rewrite the server-side acceptance timestamp'
);

select is(
  (select status || '/' || (decided_at >= now() - interval '1 minute')::text
     from public.requests
     where listing_id = 'cf000000-0000-4000-8000-000000000010'),
  'accepted/true',
  'The acceptance timestamp is unchanged after the refused write'
);

-- The outsider cannot read the request row under RLS, so the id is stashed
-- in a session setting while a permitted role reads it.
reset role;
select set_config(
  'vikka.req_l10',
  (select id::text from public.requests
    where listing_id = 'cf000000-0000-4000-8000-000000000010'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ca000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_l10')::uuid)$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An outsider still cannot cancel, whatever the status'
);

reset role;

select * from finish();

rollback;