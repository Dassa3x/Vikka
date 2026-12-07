begin;

-- Day 2 (03 Dec 2026) - request lifecycle: state machine, overlap protection,
-- agreed terms, contact privacy, handover and return (migration 20261203102000).

select plan(76);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ac000000-0000-4000-8000-00000000000a', 'life.seller@student.cinec.edu', now(), '{"full_name":"Lifecycle Seller"}'::jsonb),
  ('ac000000-0000-4000-8000-00000000000b', 'life.buyer@student.cinec.edu', now(), '{"full_name":"Lifecycle Buyer"}'::jsonb),
  ('ac000000-0000-4000-8000-00000000000c', 'life.third@student.cinec.edu', now(), '{"full_name":"Lifecycle Third"}'::jsonb),
  ('ac000000-0000-4000-8000-00000000000d', 'life.admin@local.test', now(), '{"full_name":"Lifecycle Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/LIFE/A'
where id = 'ac000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/LIFE/B'
where id = 'ac000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/LIFE/C'
where id = 'ac000000-0000-4000-8000-00000000000c';

update public.user_roles set role = 'admin'
where user_id = 'ac000000-0000-4000-8000-00000000000d';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, estimated_item_value, price_period, location, condition, status, guarantee_options)
values
  ('bc000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-00000000000a', 'A camera', 'Camera body with a strap.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 750, null, 'day', 'CINEC Campus', 'Good', 'approved', array['Show CINEC Student ID at handover']),
  ('bc000000-0000-4000-8000-000000000002', 'ac000000-0000-4000-8000-00000000000a', 'A calculator', 'Scientific calculator.', (select id from public.categories where slug = 'calculators'), 'sell', 4500, null, null, 'Malabe', 'Good', 'approved', '{}'),
  ('bc000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-00000000000a', 'A tripod', 'Small tripod.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 300, null, 'day', 'CINEC Campus', 'Like new', 'approved', '{}'),
  ('bc000000-0000-4000-8000-000000000004', 'ac000000-0000-4000-8000-00000000000a', 'A hub', 'Four-port hub.', (select id from public.categories where slug = 'electronics'), 'exchange', null, 2500, null, 'Kaduwela', 'New', 'approved', '{}'),
  ('bc000000-0000-4000-8000-000000000005', 'ac000000-0000-4000-8000-00000000000a', 'A notebook', 'Unused notebook.', (select id from public.categories where slug = 'stationery-supplies'), 'donate', 0, null, null, 'CINEC Hostel', 'New', 'approved', '{}');

update public.listings
set listing_fee_status = case when listing_type = 'donate' then 'donation' else 'legacy_exempt' end,
    listing_fee_policy_version = case when listing_type = 'donate' then 1 else 0 end
where seller_id = 'ac000000-0000-4000-8000-00000000000a';

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.confirm_handover(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.confirm_return(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.list_my_requests(text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.request_contact_details(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.cancel_request(uuid,text)', 'EXECUTE') = false,
  'A guest cannot execute the lifecycle functions'
);

select ok(
  has_function_privilege('authenticated', 'public.listing_booked_ranges(uuid)', 'EXECUTE')
  and has_function_privilege('anon', 'public.listing_booked_ranges(uuid)', 'EXECUTE'),
  'Guests and signed-in users may read the booked dates of a listing'
);

-- ===== User B sends a rental request =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 10,
         (now() at time zone 'Asia/Colombo')::date + 12,
         'Two days please'
       )$sql$,
  'User B sends a rental request for the camera'
);

select is(
  (select listing_snapshot -> 'terms' ->> 'title'
     from public.requests
     where listing_id = 'bc000000-0000-4000-8000-000000000001'
       and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  'A camera',
  'The request stores the listing terms as they are when it is sent'
);

-- Neither participant can disclose contact details while pending.
select throws_ok($sql$select public.request_contact_details((select id from public.requests where listing_id='bc000000-0000-4000-8000-000000000001' and requester_id='ac000000-0000-4000-8000-00000000000b'))$sql$, '22023', 'Pending requester cannot read contacts');
reset role;
select set_config('request.jwt.claims','{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}',true);
set local role authenticated;
select throws_ok($sql$select public.request_contact_details((select id from public.requests where listing_id='bc000000-0000-4000-8000-000000000001' and requester_id='ac000000-0000-4000-8000-00000000000b'))$sql$, '22023', 'Pending owner cannot read contacts');
reset role;
select set_config('request.jwt.claims','{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}',true);
set local role authenticated;

select is(
  (select count(*)::int from public.list_my_requests('sent')
    where owner_name is not null or requester_name is not null),
  0,
  'No participant name is shown before acceptance'
);

-- ===== Seller A accepts =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select (test_support.respond_to_request(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
            'accepted', 'Collect at the gate') ->> 'overlap_protected')),
  'true',
  'Accepting a rental reports that overlap protection is active'
);

select is(
  (select rental_days::text || '|' || agreed_price::text || '|' || (agreed_terms ->> 'title') || '|' || (agreed_terms ->> 'start_date')
     from public.requests
     where listing_id = 'bc000000-0000-4000-8000-000000000001'
       and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  '2|1500.00|A camera|' || ((now() at time zone 'Asia/Colombo')::date + 10)::text,
  'The agreed terms hold the rental days, the daily price times the days, the title and the dates'
);

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'accepted', 'Collect at the gate'
       )$sql$,
  'A repeated accept is not an error'
);

select is(
  (select status from public.requests
    where listing_id = 'bc000000-0000-4000-8000-000000000001'
      and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  'accepted',
  'The request is still accepted after the repeated click'
);

select is(
  (select (public.request_contact_details(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b')
          ) ->> 'full_name') || '|' || (public.request_contact_details(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b')
          ) ->> 'email')),
  'Lifecycle Buyer|life.buyer@student.cinec.edu',
  'The owner sees the requester name and account email after acceptance'
);

select is(
  (select count(*)::int from jsonb_object_keys(public.request_contact_details(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b')
          )) as key
    where key in ('registration_no', 'phone', 'user_id', 'id')),
  0,
  'The contact details hold no registration number, phone number or user id'
);

-- ===== Booked dates =====
reset role;
-- Keep the id of B's first request for the checks that run as other users,
-- who cannot read the row themselves.
select set_config(
  'vikka.req_b1',
  (select id::text from public.requests
    where listing_id = 'bc000000-0000-4000-8000-000000000001'
      and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  false
);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is(
  (select count(*)::int || '|' || min(start_date)::text || '|' || max(end_date)::text
     from public.listing_booked_ranges('bc000000-0000-4000-8000-000000000001')),
  '1|' || ((now() at time zone 'Asia/Colombo')::date + 10)::text || '|' || ((now() at time zone 'Asia/Colombo')::date + 12)::text,
  'A guest sees the booked dates of the camera and nothing else'
);

select is_empty(
  $sql$select * from public.listing_booked_ranges('bc000000-0000-4000-8000-000000000002')$sql$,
  'A listing without a booking has no booked dates'
);

-- ===== User C: overlapping dates are refused at submission =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 11,
         (now() at time zone 'Asia/Colombo')::date + 13,
         'Overlapping'
       )$sql$,
  '22023',
  'A request for dates that are already booked is refused'
);

select throws_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 12,
         (now() at time zone 'Asia/Colombo')::date + 14,
         'Starts on the return day'
       )$sql$,
  '22023',
  'The return day is part of the booking: a request that starts on it is refused'
);

select lives_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000001',
         (now() at time zone 'Asia/Colombo')::date + 13,
         (now() at time zone 'Asia/Colombo')::date + 15,
         'After the other booking'
       )$sql$,
  'A request for free dates is accepted'
);

select throws_ok(
  $sql$select public.request_contact_details(current_setting('vikka.req_b1')::uuid)$sql$,
  '42501',
  'A third party cannot read the contact details of a request'
);

select throws_ok(
  $sql$select public.confirm_handover(current_setting('vikka.req_b1')::uuid)$sql$,
  '42501',
  'A third party cannot confirm the handover'
);

select throws_ok(
  $sql$select public.cancel_request(current_setting('vikka.req_b1')::uuid)$sql$,
  '42501',
  'A third party cannot cancel a request'
);

-- ===== Seller A accepts C, then B cancels =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c'),
         'accepted', null
       )$sql$,
  'The owner accepts the request for the free dates'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select (public.cancel_request(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
            'My plans changed'
          ) ->> 'cancellation_policy')),
  '24h_from_acceptance_before_handover',
  'The cancellation response states the implemented cancellation policy'
);

select is(
  (select status || '|' || (cancelled_by = 'ac000000-0000-4000-8000-00000000000b')::text || '|' || coalesce(cancellation_reason, '')
     from public.requests
     where listing_id = 'bc000000-0000-4000-8000-000000000001'
       and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  'cancelled|true|My plans changed',
  'The cancellation records who cancelled and why'
);

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'My plans changed'
       )$sql$,
  'A repeated cancellation is not an error'
);

select throws_ok(
  $sql$select public.request_contact_details(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'Contact details are shared only after acceptance and are unavailable for cancelled or declined requests',
  'Contact details are refused again after a cancellation, with a clear message'
);

select is(
  (select count(*)::int from public.listing_booked_ranges('bc000000-0000-4000-8000-000000000001')),
  1,
  'The cancelled booking no longer blocks its dates'
);

-- ===== Overlap protection at acceptance (tripod) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000003',
         (now() at time zone 'Asia/Colombo')::date + 20,
         (now() at time zone 'Asia/Colombo')::date + 22,
         'B on the tripod'
       )$sql$,
  'User B requests the tripod'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000003',
         (now() at time zone 'Asia/Colombo')::date + 21,
         (now() at time zone 'Asia/Colombo')::date + 23,
         'C on the tripod'
       )$sql$,
  'User C requests overlapping dates while B is still pending'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts B'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c'),
         'accepted', null
       )$sql$,
  '22023',
  'Accepting the overlapping request is refused'
);

select is(
  (select status from public.requests
    where listing_id = 'bc000000-0000-4000-8000-000000000003'
      and requester_id = 'ac000000-0000-4000-8000-00000000000c'),
  'pending',
  'The refused request stays pending'
);

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'The item needs a repair'
       )$sql$,
  'The owner cancels the accepted request before the handover'
);

select is(
  (select status || '|' || (cancelled_by = 'ac000000-0000-4000-8000-00000000000a')::text || '|' || (decided_at is not null)::text
     from public.requests
     where listing_id = 'bc000000-0000-4000-8000-000000000003'
       and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  'cancelled|true|true',
  'The owner cancellation is recorded and keeps the original decision time'
);

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c'),
         'accepted', null
       )$sql$,
  'After the cancellation the dates are free and C can be accepted'
);

-- ===== One accepted request at a time for a sale =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bc000000-0000-4000-8000-000000000002', null, null, 'B on the calculator')$sql$,
  'User B requests the calculator'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bc000000-0000-4000-8000-000000000002', null, null, 'C on the calculator')$sql$,
  'User C also requests the calculator'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000002'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts B for the calculator'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000002'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c'),
         'accepted', null
       )$sql$,
  '22023',
  'A second accepted request on a sale is refused'
);

select is(
  (select agreed_price::text || '|' || coalesce(rental_days::text, 'none')
     from public.requests
     where listing_id = 'bc000000-0000-4000-8000-000000000002'
       and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
  '4500.00|none',
  'A sale stores the listing price and no rental days'
);

-- ===== Terms changed after the request was sent =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bc000000-0000-4000-8000-000000000004', null, null, 'B on the hub')$sql$,
  'User B requests the hub'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set price = 500 where id = 'bc000000-0000-4000-8000-000000000004'$sql$,
  'The owner changes the price of the hub'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.admin_approve_listing('bc000000-0000-4000-8000-000000000004')$sql$,
  'The admin publishes the changed listing again'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000004'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  '22023',
  'A request sent under the old terms cannot be accepted under the new ones'
);

-- ===== A listing that is no longer published =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('bc000000-0000-4000-8000-000000000005', null, null, 'B on the notebook')$sql$,
  'User B requests the notebook'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'bc000000-0000-4000-8000-000000000005'$sql$,
  'The owner deactivates the notebook'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000005'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  '22023',
  'A request on a deactivated listing cannot be accepted'
);

-- ===== The state machine holds for every writer =====
reset role;

select throws_ok(
  $sql$update public.requests set status = 'completed'
        where listing_id = 'bc000000-0000-4000-8000-000000000005'$sql$,
  '22023',
  'A pending request cannot jump to completed, even for the service role'
);

select throws_ok(
  $sql$update public.requests set status = 'handed_over'
        where listing_id = 'bc000000-0000-4000-8000-000000000002'
          and requester_id = 'ac000000-0000-4000-8000-00000000000b'$sql$,
  '22023',
  'A sale cannot move to handed_over'
);

select throws_ok(
  $sql$update public.requests set start_date = (now() at time zone 'Asia/Colombo')::date + 30
        where listing_id = 'bc000000-0000-4000-8000-000000000003'
          and requester_id = 'ac000000-0000-4000-8000-00000000000c'$sql$,
  '42501',
  'The dates of a request cannot be changed after it was sent'
);

-- ===== Handover and return of a rental (camera, User C) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.confirm_return(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c')
       )$sql$,
  '22023',
  'The return cannot be confirmed before the handover'
);

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000c')
          ) ->> 'status'),
  'accepted',
  'One confirmation alone does not change the status'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000c')
          ) ->> 'status'),
  'handed_over',
  'The rental is handed over when both participants have confirmed'
);

select lives_ok(
  $sql$select public.confirm_handover(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c')
       )$sql$,
  'A repeated handover confirmation is not an error'
);

select throws_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c')
       )$sql$,
  '22023',
  'A request cannot be cancelled after the handover is confirmed'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000c')
          ) ->> 'status'),
  'handed_over',
  'One return confirmation alone does not complete the rental'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000001'
                and requester_id = 'ac000000-0000-4000-8000-00000000000c')
          ) ->> 'status'),
  'completed',
  'The rental is completed when both participants have confirmed the return'
);

select lives_ok(
  $sql$select public.confirm_return(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000001'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c')
       )$sql$,
  'A repeated return confirmation is not an error'
);

select is_empty(
  $sql$select * from public.listing_booked_ranges('bc000000-0000-4000-8000-000000000001')$sql$,
  'A completed rental no longer blocks its dates'
);

-- ===== Handover of a sale (calculator, User B) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000002'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b')
          ) ->> 'status'),
  'accepted',
  'The buyer confirms the handover of the calculator first'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
            (select id from public.requests
              where listing_id = 'bc000000-0000-4000-8000-000000000002'
                and requester_id = 'ac000000-0000-4000-8000-00000000000b')
          ) ->> 'status'),
  'completed',
  'A sale is completed when both participants have confirmed the handover'
);

select throws_ok(
  $sql$select public.confirm_return(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000002'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'A sale has no return to confirm'
);

-- ===== Upgrade path: requests that existed before the migration =====
-- Written with the triggers off, the way rows created by migration
-- 20261202110000 look: no recorded terms.
reset role;

-- The check on the agreed terms did not exist before the migration. It is
-- removed and added again, exactly as the migration adds it, so that rows of
-- the old shape can be written.
alter table public.requests drop constraint requests_agreed_fields;
set local session_replication_role = replica;

insert into public.requests (listing_id, requester_id, owner_id, request_type, status, start_date, end_date, message, decided_at)
values
  ('bc000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-00000000000b', 'ac000000-0000-4000-8000-00000000000a', 'rent', 'pending', (now() at time zone 'Asia/Colombo')::date + 40, (now() at time zone 'Asia/Colombo')::date + 42, 'Sent before the migration', null),
  ('bc000000-0000-4000-8000-000000000004', 'ac000000-0000-4000-8000-00000000000c', 'ac000000-0000-4000-8000-00000000000a', 'exchange', 'accepted', null, null, 'Accepted before the migration', now());

set local session_replication_role = origin;

alter table public.requests
  add constraint requests_agreed_fields check (
    (status in ('accepted', 'handed_over', 'completed') and agreed_terms <> '{}'::jsonb)
    or (status = 'cancelled')
    or (
      status in ('pending', 'rejected')
      and agreed_terms = '{}'::jsonb
      and agreed_price is null
      and rental_days is null
    )
  ) not valid;

select is(
  (select count(*)::int from public.requests
    where listing_id = 'bc000000-0000-4000-8000-000000000004'
      and requester_id = 'ac000000-0000-4000-8000-00000000000c'
      and status = 'accepted'
      and agreed_terms = '{}'::jsonb),
  1,
  'An older accepted request without agreed terms is allowed to exist'
);

select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select listing_title || '|' || listing_status
     from public.list_my_requests('received')
     where listing_id = 'bc000000-0000-4000-8000-000000000003'
       and requester_id = 'ac000000-0000-4000-8000-00000000000b'
       and status = 'pending'),
  'A tripod|approved',
  'The list shows the current title of the listing, also for an older request'
);

select throws_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'
             and status = 'pending'),
         'accepted', null
       )$sql$,
  '22023',
  'An older pending request without recorded terms cannot be accepted'
);

select throws_ok(
  $sql$select public.confirm_handover(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000004'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c')
       )$sql$,
  '22023',
  'An older accepted request without recorded terms cannot be handed over'
);

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000004'
             and requester_id = 'ac000000-0000-4000-8000-00000000000c'),
         'Agreed before the terms were recorded'
       )$sql$,
  'The owner can cancel the older accepted request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'
             and status = 'pending')
       )$sql$,
  'The requester cancels the older pending request'
);

select lives_ok(
  $sql$select test_support.submit_request(
         'bc000000-0000-4000-8000-000000000003',
         (now() at time zone 'Asia/Colombo')::date + 40,
         (now() at time zone 'Asia/Colombo')::date + 42,
         'Sent again'
       )$sql$,
  'After the cancellation the requester can send a new request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'bc000000-0000-4000-8000-000000000003'
             and requester_id = 'ac000000-0000-4000-8000-00000000000b'
             and status = 'pending'),
         'accepted', null
       )$sql$,
  'The new request can be accepted'
);

-- ===== The read model =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ac000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.list_my_requests('sent')),
  0,
  'The seller has sent no request'
);

select is(
  (select count(*)::int from public.list_my_requests('received')),
  (select count(*)::int from public.requests),
  'The seller receives every request on their listings and nothing else'
);

select is(
  (select count(*)::int from public.list_my_requests('received')
    where listing_id = 'bc000000-0000-4000-8000-000000000004'
      and status = 'pending'
      and requester_name is null),
  1,
  'The name of a requester is still hidden while the request is pending'
);

select is(
  (select count(*)::int from public.list_my_requests('received')
    where listing_id = 'bc000000-0000-4000-8000-000000000002'
      and requester_name = 'Lifecycle Buyer'),
  1,
  'The name of a requester is shown after acceptance'
);

select throws_ok(
  $sql$select * from public.list_my_requests('everything')$sql$,
  '22023',
  'An unknown direction is refused'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select * from public.list_my_requests('all')$sql$,
  '42501',
  'A guest cannot list requests'
);

reset role;

select * from finish();

rollback;
