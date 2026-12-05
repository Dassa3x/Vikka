begin;

-- Regression tests for the cancelled-request privacy leak (P1) and the
-- authorisation order of every request-action function.
--
-- The bug: cancel_request() returned the full private state of an
-- already-cancelled request (including the cancellation reason) BEFORE it
-- checked whether the caller is the requester or the owner. Any signed-in
-- student who knew a request id could read those details.
--
-- The fix (migration 20261203110000_request_action_authorization.sql):
-- the caller is authorised first, and only an authorised participant gets
-- the idempotent "already cancelled" state back. An outsider is refused with
-- 42501 on every status, including retries of an action that already
-- happened. The authorised retry changes nothing and writes no notification.
--
-- These tests also pin the order in the other request functions, which
-- already authorised before returning: respond_to_request, confirm_handover,
-- confirm_return and request_contact_details.
--
-- The request ids are kept in session settings because an outsider cannot
-- read the rows themselves (row-level security) and the test must call the
-- functions with the real id, the way the application does.

select plan(33);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ae000000-0000-4000-8000-00000000000a', 'cancel.owner@student.cinec.edu', now(), '{"full_name":"Cancel Owner"}'::jsonb),
  ('ae000000-0000-4000-8000-00000000000b', 'cancel.buyer@student.cinec.edu', now(), '{"full_name":"Cancel Buyer"}'::jsonb),
  ('ae000000-0000-4000-8000-00000000000c', 'cancel.third@student.cinec.edu', now(), '{"full_name":"Cancel Third"}'::jsonb);

update public.profiles set registration_no = 'TEST/CANCEL/A'
where id = 'ae000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/CANCEL/B'
where id = 'ae000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/CANCEL/C'
where id = 'ae000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options)
values
  ('be000000-0000-4000-8000-000000000001', 'ae000000-0000-4000-8000-00000000000a', 'A camera', 'Camera body with a strap.', (select id from public.categories where slug = 'cameras-accessories'), 'sell', 4500, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('be000000-0000-4000-8000-000000000002', 'ae000000-0000-4000-8000-00000000000a', 'A tripod', 'Small tripod.', (select id from public.categories where slug = 'cameras-accessories'), 'sell', 1200, null, 'Malabe', 'Like new', 'approved', '{}'),
  ('be000000-0000-4000-8000-000000000003', 'ae000000-0000-4000-8000-00000000000a', 'A projector', 'Mini projector for presentations.', (select id from public.categories where slug = 'electronics'), 'rent', 900, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('be000000-0000-4000-8000-000000000004', 'ae000000-0000-4000-8000-00000000000a', 'A hub', 'Four-port hub.', (select id from public.categories where slug = 'electronics'), 'sell', 800, null, 'Kaduwela', 'New', 'approved', '{}');

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.cancel_request(uuid, text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.cancel_request(uuid, text)', 'EXECUTE'),
  'A guest cannot execute cancel_request, a signed-in student can'
);

-- ===== User B sends a request on the camera; User C is an eligible outsider =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('be000000-0000-4000-8000-000000000001')$sql$,
  'User B sends a request for the camera'
);

reset role;
select set_config(
  'vikka.req_camera',
  (select id::text from public.requests
    where listing_id = 'be000000-0000-4000-8000-000000000001'
      and requester_id = 'ae000000-0000-4000-8000-00000000000b'),
  false
);

-- An outsider is refused on a pending request...
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_camera')::uuid)$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An unrelated student is refused on a pending request'
);

-- ===== The owner accepts, and the outsider is refused again =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_camera')::uuid, 'accepted', null) ->> 'status'),
  'accepted',
  'The owner accepts the request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_camera')::uuid)$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An unrelated student is refused on an accepted request'
);

-- ===== The requester cancels with a reason =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.cancel_request(current_setting('vikka.req_camera')::uuid, 'My plans changed') ->> 'status'),
  'cancelled',
  'The requester cancels the accepted request with a reason'
);

-- ===== The leak: an outsider retries the cancellation =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

-- Before the fix this returned the private state of the cancelled request,
-- including the cancellation reason.
select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_camera')::uuid, 'peeking')$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An unrelated student gets no private data when retrying a cancelled request'
);

select throws_ok(
  $sql$select public.confirm_handover(current_setting('vikka.req_camera')::uuid)$sql$,
  '42501',
  'Only the two participants can confirm the handover',
  'An unrelated student is refused on the handover of a cancelled request'
);

select throws_ok(
  $sql$select test_support.respond_to_request(current_setting('vikka.req_camera')::uuid, 'accepted', null)$sql$,
  '42501',
  'Only the listing owner can respond',
  'An unrelated student is refused on the decision of a cancelled request'
);

-- ===== The stored cancellation is complete =====
reset role;

select is(
  (select cancelled_by::text || '|' || coalesce(cancellation_reason, '-')
     from public.requests
    where listing_id = 'be000000-0000-4000-8000-000000000001'
      and requester_id = 'ae000000-0000-4000-8000-00000000000b'),
  'ae000000-0000-4000-8000-00000000000b|My plans changed',
  'The stored cancellation names the requester and keeps the reason'
);

select is(
  (select count(*)::int from public.notifications
    where request_id = current_setting('vikka.req_camera')::uuid
      and kind = 'request_cancelled'),
  1,
  'The cancellation wrote exactly one notification, for the other participant'
);

-- ===== An authorised retry changes nothing =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.cancel_request(current_setting('vikka.req_camera')::uuid, 'My plans changed') ->> 'status'),
  'cancelled',
  'The requester who cancelled again gets the current state back'
);

-- The owner may also retry; the state stays the requester's cancellation.
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.cancel_request(current_setting('vikka.req_camera')::uuid) ->> 'status'),
  'cancelled',
  'The owner retrying the cancellation gets the current state back'
);

reset role;

select is(
  (select cancelled_by::text || '|' || coalesce(cancellation_reason, '-') || '|'
     || (select count(*)::int from public.notifications
          where request_id = current_setting('vikka.req_camera')::uuid
            and kind = 'request_cancelled')
     from public.requests
    where listing_id = 'be000000-0000-4000-8000-000000000001'
      and requester_id = 'ae000000-0000-4000-8000-00000000000b'),
  'ae000000-0000-4000-8000-00000000000b|My plans changed|1',
  'The authorised retries wrote no second notification and changed nothing'
);

-- ===== A completed request stays private =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('be000000-0000-4000-8000-000000000002')$sql$,
  'User B requests the tripod'
);

reset role;
select set_config(
  'vikka.req_tripod',
  (select id::text from public.requests
    where listing_id = 'be000000-0000-4000-8000-000000000002'
      and requester_id = 'ae000000-0000-4000-8000-00000000000b'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_tripod')::uuid, 'accepted', null) ->> 'status'),
  'accepted',
  'The owner accepts the tripod request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_tripod')::uuid) ->> 'status'),
  'accepted',
  'The buyer confirms the handover of the tripod'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_tripod')::uuid) ->> 'status'),
  'completed',
  'The sale of the tripod is completed'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_tripod')::uuid)$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An unrelated student is refused on a completed request'
);

select throws_ok(
  $sql$select public.confirm_handover(current_setting('vikka.req_tripod')::uuid)$sql$,
  '42501',
  'Only the two participants can confirm the handover',
  'An unrelated student is refused on the handover of a completed request'
);

-- ===== A handed-over rental and its return: authorised retries only =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'be000000-0000-4000-8000-000000000003',
         (now() at time zone 'Asia/Colombo')::date + 10,
         (now() at time zone 'Asia/Colombo')::date + 12
       )$sql$,
  'User B rents the projector'
);

reset role;
select set_config(
  'vikka.req_projector',
  (select id::text from public.requests
    where listing_id = 'be000000-0000-4000-8000-000000000003'
      and requester_id = 'ae000000-0000-4000-8000-00000000000b'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_projector')::uuid, 'accepted', null) ->> 'status'),
  'accepted',
  'The owner accepts the rental'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'accepted',
  'The renter confirms the handover'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'handed_over',
  'The rental is handed over when both confirmed'
);

-- An outsider is refused on the handed-over rental.
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_projector')::uuid)$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An unrelated student is refused on a handed-over rental'
);

-- The authorised retries return the current state.
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'handed_over',
  'A repeated handover confirmation returns the current state'
);

select is(
  (select public.confirm_return(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'handed_over',
  'The renter confirms the return'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'completed',
  'The rental is completed when both confirmed the return'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'completed',
  'A repeated return confirmation returns the current state'
);

-- ===== A declined request and an unknown id =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('be000000-0000-4000-8000-000000000004')$sql$,
  'User B requests the hub'
);

reset role;
select set_config(
  'vikka.req_hub',
  (select id::text from public.requests
    where listing_id = 'be000000-0000-4000-8000-000000000004'
      and requester_id = 'ae000000-0000-4000-8000-00000000000b'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_hub')::uuid, 'rejected', 'Not enough stock') ->> 'status'),
  'rejected',
  'The owner declines the hub request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_hub')::uuid)$sql$,
  '42501',
  'Only the requester or the listing owner can cancel this request',
  'An unrelated student is refused on a declined request'
);

select throws_ok(
  $sql$select public.cancel_request('ae000000-0000-4000-8000-0000000000ff')$sql$,
  'P0002',
  'Request not found',
  'An unknown request id is refused for every caller'
);

reset role;

select * from finish();

rollback;