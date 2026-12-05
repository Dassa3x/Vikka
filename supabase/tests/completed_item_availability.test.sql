begin;

-- Regression tests for "completed items can be transacted again" (P2).
--
-- The bug: after a Sell, Exchange or Donate request was completed, the
-- listing stayed 'approved'. Another buyer could send a request and the
-- owner could accept it, so the same item was offered twice; the owner
-- could also reactivate, edit or delete the item's listing afterwards.
--
-- The fix (migration 20261203111000_completed_item_availability.sql): a new
-- terminal listing status 'transferred'. When a non-rent request reaches
-- 'completed', a trigger moves the listing out of the marketplace in the
-- same transaction. Every availability check already requires 'approved',
-- so pending requests, new requests, accepts, reactivation, edits and
-- deletes are all refused by the server. A returned rental keeps its
-- 'approved' status and stays reusable; a cancelled transaction never
-- transfers the item. Requests, ratings, reports and the audit history are
-- never touched.
--
-- These tests fail on the previous migrations (the completed listing stays
-- 'approved' and the second transaction is possible) and pass on the new
-- ones. The request ids are kept in session settings because the outsider
-- cannot read the request rows themselves.

select plan(59);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('af000000-0000-4000-8000-00000000000a', 'avail.owner@student.cinec.edu', now(), '{"full_name":"Avail Owner"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000b', 'avail.buyer@student.cinec.edu', now(), '{"full_name":"Avail Buyer"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000c', 'avail.third@student.cinec.edu', now(), '{"full_name":"Avail Third"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000d', 'avail.admin@local.test', now(), '{"full_name":"Avail Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/AVAIL/A'
where id = 'af000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/AVAIL/B'
where id = 'af000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/AVAIL/C'
where id = 'af000000-0000-4000-8000-00000000000c';

update public.user_roles set role = 'admin'
where user_id = 'af000000-0000-4000-8000-00000000000d';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options)
values
  ('bf000000-0000-4000-8000-000000000001', 'af000000-0000-4000-8000-00000000000a', 'A camera', 'Camera body with a strap.', (select id from public.categories where slug = 'cameras-accessories'), 'sell', 4500, null, 'CINEC Campus', 'Good', 'approved', '{}'),
  ('bf000000-0000-4000-8000-000000000002', 'af000000-0000-4000-8000-00000000000a', 'A projector', 'Mini projector.', (select id from public.categories where slug = 'electronics'), 'rent', 900, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('bf000000-0000-4000-8000-000000000003', 'af000000-0000-4000-8000-00000000000a', 'A hub', 'Four-port hub.', (select id from public.categories where slug = 'electronics'), 'exchange', null, null, 'Kaduwela', 'New', 'approved', '{}'),
  ('bf000000-0000-4000-8000-000000000004', 'af000000-0000-4000-8000-00000000000a', 'A notebook', 'Unused notebook.', (select id from public.categories where slug = 'stationery-supplies'), 'donate', 0, null, 'CINEC Hostel', 'New', 'approved', '{}'),
  ('bf000000-0000-4000-8000-000000000005', 'af000000-0000-4000-8000-00000000000a', 'A tripod', 'Small tripod.', (select id from public.categories where slug = 'cameras-accessories'), 'sell', 1200, null, 'Malabe', 'Like new', 'approved', '{}'),
  ('bf000000-0000-4000-8000-000000000006', 'af000000-0000-4000-8000-00000000000a', 'A calculator', 'Scientific calculator.', (select id from public.categories where slug = 'calculators'), 'sell', 300, null, 'Malabe', 'Good', 'approved', '{}');

-- ===== The new status and trigger exist =====
select is(
  (select count(*)::int from pg_constraint
    where conrelid = 'public.listings'::regclass
      and conname = 'listings_status_check'
      and pg_get_constraintdef(oid) like '%transferred%'),
  1,
  'The listing status constraint accepts transferred'
);

select is(
  (select count(*)::int from pg_constraint
    where conrelid = 'public.listing_moderation_log'::regclass
      and conname in ('listing_moderation_log_previous_status_check', 'listing_moderation_log_new_status_check')
      and pg_get_constraintdef(oid) like '%transferred%'),
  2,
  'The moderation log can record a transferred status without a schema change'
);

select is(
  (select count(*)::int from pg_trigger
    where tgrelid = 'public.requests'::regclass
      and tgname = 'requests_mark_listing_transferred'
      and not tgisinternal),
  1,
  'A trigger marks the listing when a non-rent request is completed'
);

-- ===== A completed sale transfers the item =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bf000000-0000-4000-8000-000000000001')$sql$,
  'User B requests the camera'
);

reset role;
select set_config(
  'vikka.req_camera',
  (select id::text from public.requests
    where listing_id = 'bf000000-0000-4000-8000-000000000001'
      and requester_id = 'af000000-0000-4000-8000-00000000000b'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_camera')::uuid, 'accepted', null) ->> 'status'),
  'accepted',
  'The owner accepts the camera request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_camera')::uuid) ->> 'status'),
  'accepted',
  'The buyer confirms the handover'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_camera')::uuid) ->> 'status'),
  'completed',
  'The sale is completed'
);

reset role;

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  'transferred',
  'The completed sale moved the listing to transferred'
);

-- Another buyer cannot request the item again...
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select test_support.submit_request('bf000000-0000-4000-8000-000000000001')$sql$,
  '22023',
  'transferred through a completed request',
  'A second buyer cannot request a transferred item'
);

-- ...and the item is gone from the public marketplace...
select is(
  (select count(*)::int from public.browse_listings(p_limit => 60)
    where id = 'bf000000-0000-4000-8000-000000000001'),
  0,
  'Browse no longer returns the transferred item'
);

select is(
  (select count(*)::int from public.listings
    where id = 'bf000000-0000-4000-8000-000000000001'),
  0,
  'A stranger can no longer read the transferred listing row'
);

-- ...while the owner keeps it and its history.
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listings
    where id = 'bf000000-0000-4000-8000-000000000001'),
  1,
  'The owner still reads the transferred listing'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select listing_status from public.list_my_requests('sent')
    where id = current_setting('vikka.req_camera')::uuid),
  'transferred',
  'The request list shows the item as transferred'
);

-- A repeated confirmation changes nothing more.
select is(
  (select public.confirm_handover(current_setting('vikka.req_camera')::uuid) ->> 'status'),
  'completed',
  'A repeated confirmation of the completed sale returns the current state'
);

reset role;

select is(
  (select count(*)::int from public.notifications
    where request_id = current_setting('vikka.req_camera')::uuid
      and kind = 'exchange_completed'),
  2,
  'The completion notification was not written twice'
);

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  'transferred',
  'The retry did not change the listing again'
);

-- ===== The owner cannot reactivate, edit or delete the transferred item =====
-- These run as the authenticated owner: the row-level security policies and
-- the owner rules only apply to the client roles, and the point of the test
-- is what the owner can do through the API.
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$update public.listings set status = 'pending' where id = 'bf000000-0000-4000-8000-000000000001'$sql$,
  '22023',
  'transferred after a completed request',
  'The owner cannot send the transferred listing back for review'
);

select throws_ok(
  $sql$update public.listings set title = 'A different title' where id = 'bf000000-0000-4000-8000-000000000001'$sql$,
  '22023',
  'transferred after a completed request',
  'The owner cannot edit the transferred listing'
);

select lives_ok(
  $sql$delete from public.listings where id = 'bf000000-0000-4000-8000-000000000001'$sql$,
  'The owner delete removes nothing: the row is no longer updatable or deletable'
);

select is(
  (select (select count(*)::int from public.listings where id = 'bf000000-0000-4000-8000-000000000001')::text
     || '|'
     || (select count(*)::int from public.requests where listing_id = 'bf000000-0000-4000-8000-000000000001')::text),
  '1|1',
  'The listing and its request history still exist'
);

-- An admin cannot republish it either.
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_approve_listing('bf000000-0000-4000-8000-000000000001')$sql$,
  'P0001',
  'not pending approval',
  'An admin cannot approve a transferred listing'
);

-- ===== A completed rental stays reusable =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'bf000000-0000-4000-8000-000000000002',
         (now() at time zone 'Asia/Colombo')::date + 10,
         (now() at time zone 'Asia/Colombo')::date + 12
       )$sql$,
  'User B rents the projector'
);

reset role;
select set_config(
  'vikka.req_projector',
  (select id::text from public.requests
    where listing_id = 'bf000000-0000-4000-8000-000000000002'
      and requester_id = 'af000000-0000-4000-8000-00000000000b'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_projector')::uuid, 'accepted', null) ->> 'status'),
  'accepted',
  'The owner accepts the rental'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'accepted',
  'The renter confirms the handover'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'handed_over',
  'The rental is handed over'
);

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000002'),
  'approved',
  'A handed-over rental does not transfer the listing'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'handed_over',
  'The renter confirms the return'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(current_setting('vikka.req_projector')::uuid) ->> 'status'),
  'completed',
  'The rental is completed after the return'
);

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000002'),
  'approved',
  'A completed rental keeps the listing published for reuse'
);

select is(
  (select count(*)::int from public.listing_booked_ranges('bf000000-0000-4000-8000-000000000002')),
  0,
  'The completed rental released its dates'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.submit_request(
            'bf000000-0000-4000-8000-000000000002',
            (now() at time zone 'Asia/Colombo')::date + 20,
            (now() at time zone 'Asia/Colombo')::date + 21
          ) ->> 'status'),
  'pending',
  'Another student can rent the returned item again'
);

-- ===== A completed exchange transfers the item, even from deactivated =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bf000000-0000-4000-8000-000000000003')$sql$,
  'User B offers an exchange for the hub'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000003'
                and requester_id = 'af000000-0000-4000-8000-00000000000b'),
            'accepted', null
          ) ->> 'status'),
  'accepted',
  'The owner accepts the exchange'
);

select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'bf000000-0000-4000-8000-000000000003'$sql$,
  'The owner deactivates the listing while the exchange is open'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000003'
                and requester_id = 'af000000-0000-4000-8000-00000000000b')
          ) ->> 'status'),
  'accepted',
  'The exchange partner confirms the handover'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000003'
                and requester_id = 'af000000-0000-4000-8000-00000000000b')
          ) ->> 'status'),
  'completed',
  'The exchange is completed'
);

select is(
  (select status || '|' || (case when deactivated_at is null then 'cleared' else 'kept' end)
     from public.listings where id = 'bf000000-0000-4000-8000-000000000003'),
  'transferred|kept',
  'The completed exchange transferred the deactivated listing and kept its deactivation timestamp'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select test_support.submit_request('bf000000-0000-4000-8000-000000000003')$sql$,
  '22023',
  'transferred through a completed request',
  'A transferred exchange item cannot be requested again'
);

-- ===== A completed donation transfers the item =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bf000000-0000-4000-8000-000000000004')$sql$,
  'User B requests the donation of the notebook'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000004'
                and requester_id = 'af000000-0000-4000-8000-00000000000b'),
            'accepted', null
          ) ->> 'status'),
  'accepted',
  'The owner accepts the donation'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000004'
                and requester_id = 'af000000-0000-4000-8000-00000000000b')
          ) ->> 'status'),
  'accepted',
  'The donor-side participant confirms'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000004'
                and requester_id = 'af000000-0000-4000-8000-00000000000b')
          ) ->> 'status'),
  'completed',
  'The donation is completed'
);

reset role;

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000004'),
  'transferred',
  'The completed donation transferred the listing'
);

-- ===== A cancelled transaction does not transfer the item =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bf000000-0000-4000-8000-000000000006')$sql$,
  'User B requests the calculator'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000006'
                and requester_id = 'af000000-0000-4000-8000-00000000000b'),
            'accepted', null
          ) ->> 'status'),
  'accepted',
  'The owner accepts the calculator request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.cancel_request(
            (select id from public.requests
              where listing_id = 'bf000000-0000-4000-8000-000000000006'
                and requester_id = 'af000000-0000-4000-8000-00000000000b'),
            'Found another one'
          ) ->> 'status'),
  'cancelled',
  'The requester cancels the accepted calculator request'
);

reset role;

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000006'),
  'approved',
  'A cancelled sale did not transfer the listing'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.submit_request('bf000000-0000-4000-8000-000000000006') ->> 'status'),
  'pending',
  'The calculator is still available after the cancellation'
);

-- ===== A pending request cannot bypass the terminal availability =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.submit_request('bf000000-0000-4000-8000-000000000005') ->> 'status'),
  'pending',
  'User B sends a pending request for the tripod'
);

reset role;
select set_config(
  'vikka.req_tripod_b',
  (select id::text from public.requests
    where listing_id = 'bf000000-0000-4000-8000-000000000005'
      and requester_id = 'af000000-0000-4000-8000-00000000000b'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.submit_request('bf000000-0000-4000-8000-000000000005') ->> 'status'),
  'pending',
  'User C sends another pending request for the same tripod'
);

reset role;
select set_config(
  'vikka.req_tripod_c',
  (select id::text from public.requests
    where listing_id = 'bf000000-0000-4000-8000-000000000005'
      and requester_id = 'af000000-0000-4000-8000-00000000000c'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(current_setting('vikka.req_tripod_c')::uuid, 'accepted', null) ->> 'status'),
  'accepted',
  'The owner accepts User C request while User B waits'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_tripod_c')::uuid) ->> 'status'),
  'accepted',
  'User C confirms the handover'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(current_setting('vikka.req_tripod_c')::uuid) ->> 'status'),
  'completed',
  'The tripod sale is completed'
);

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000005'),
  'transferred',
  'The tripod listing is transferred'
);

-- The pending request of User B can no longer be accepted.
select throws_ok(
  $sql$select test_support.respond_to_request(current_setting('vikka.req_tripod_b')::uuid, 'accepted', null)$sql$,
  '22023',
  'transferred through a completed request',
  'The pending request cannot be accepted on a transferred listing'
);

select is(
  (select status from public.requests where id = current_setting('vikka.req_tripod_b')::uuid),
  'pending',
  'The refused request stays pending; nothing was rewritten'
);

-- The requester can still cancel it, and that does not touch the listing.
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.cancel_request(current_setting('vikka.req_tripod_b')::uuid, 'The item is gone') ->> 'status'),
  'cancelled',
  'User B cancels the stale pending request'
);

reset role;

select is(
  (select status from public.listings where id = 'bf000000-0000-4000-8000-000000000005'),
  'transferred',
  'Cancelling the stale request did not change the transferred listing'
);

-- ===== The migration backfill semantics on legacy rows =====
-- Rows written before the lifecycle migration, the way the upgrade path of
-- 20261203102000 describes them: no triggers, completed sale, approved
-- listing. The backfill of 20261203111000 must move exactly those listings.
set local session_replication_role = replica;

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options)
values
  ('bf000000-0000-4000-8000-000000000007', 'af000000-0000-4000-8000-00000000000a', 'Legacy camera', 'Sold before the fix.', (select id from public.categories where slug = 'cameras-accessories'), 'sell', 2000, null, 'Malabe', 'Good', 'approved', '{}'),
  ('bf000000-0000-4000-8000-000000000008', 'af000000-0000-4000-8000-00000000000a', 'Legacy projector', 'Rented before the fix.', (select id from public.categories where slug = 'electronics'), 'rent', 500, 'day', 'Malabe', 'Good', 'approved', '{}');

insert into public.requests (
  id, listing_id, requester_id, owner_id, request_type, status, start_date, end_date,
  decided_at, agreed_terms, agreed_price, rental_days,
  owner_handover_confirmed_at, requester_handover_confirmed_at, handed_over_at,
  owner_return_confirmed_at, requester_return_confirmed_at, completed_at
)
values
  ('c0000000-0000-4000-8000-0000000000f1', 'bf000000-0000-4000-8000-000000000007', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'sell', 'completed',
   null, null, now() - interval '5 days', '{"title":"Legacy camera"}'::jsonb, 2000, null,
   now() - interval '4 days', now() - interval '4 days', now() - interval '4 days',
   null, null, now() - interval '4 days'),
  ('c0000000-0000-4000-8000-0000000000f2', 'bf000000-0000-4000-8000-000000000008', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'completed',
   (now() at time zone 'Asia/Colombo')::date - 10, (now() at time zone 'Asia/Colombo')::date - 8,
   now() - interval '10 days', '{"title":"Legacy projector"}'::jsonb, 1000, 2,
   now() - interval '9 days', now() - interval '9 days', now() - interval '9 days',
   now() - interval '8 days', now() - interval '8 days', now() - interval '8 days');

set local session_replication_role = origin;

-- The backfill statement of migration 20261203111000, run again here. It is
-- idempotent: it only moves listings that still have a completed non-rent
-- transaction and are still published or deactivated.
update public.listings as l
set status = 'transferred'
where l.status in ('approved', 'deactivated')
  and exists (
    select 1 from public.requests r
    where r.listing_id = l.id
      and r.request_type <> 'rent'
      and r.status = 'completed'
  );

select is(
  (select string_agg(id::text, ',' order by id)
     from public.listings
    where status = 'transferred'
      and id in ('bf000000-0000-4000-8000-000000000007', 'bf000000-0000-4000-8000-000000000008')),
  'bf000000-0000-4000-8000-000000000007',
  'The backfill transfers the legacy completed sale and leaves the legacy rental'
);

reset role;

select * from finish();

rollback;