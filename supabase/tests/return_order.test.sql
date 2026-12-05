begin;

-- Regression tests for the agreed rental return flow (decision of 03 Dec
-- 2026) and the transaction-issue gate:
--
--   * the customer reports the return first ("I returned the item"); the
--     owner confirms receipt only after checking the item;
--   * the order is enforced on the server, not only in the UI;
--   * the report alone does not complete the rental and does not release the
--     booking; only both confirmations complete it;
--   * repeated clicks are safe and never duplicate the notification;
--   * a handed-over rental whose customer already reported the return is not
--     derived as overdue - the report is one participant's statement, not a
--     verified physical fact;
--   * while an issue is open on the request the owner's confirmation is
--     refused, so the rental stays unresolved until an admin handled it; the
--     admin decision completes nothing by itself.
--
-- These tests fail on the previous migrations (the owner could confirm the
-- return first, a reported return still counted as overdue, no issue gate)
-- and pass on the new ones.

select plan(33);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('d0000000-0000-4000-8000-00000000000a', 'return.owner@student.cinec.edu', now(), '{"full_name":"Return Owner"}'::jsonb),
  ('d0000000-0000-4000-8000-00000000000b', 'return.renter@student.cinec.edu', now(), '{"full_name":"Return Renter"}'::jsonb),
  ('d0000000-0000-4000-8000-00000000000c', 'return.third@student.cinec.edu', now(), '{"full_name":"Return Third"}'::jsonb),
  ('d0000000-0000-4000-8000-00000000000d', 'return.admin@local.test', now(), '{"full_name":"Return Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/RET/A'
where id = 'd0000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/RET/B'
where id = 'd0000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/RET/C'
where id = 'd0000000-0000-4000-8000-00000000000c';

update public.user_roles set role = 'admin'
where user_id = 'd0000000-0000-4000-8000-00000000000d';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options)
values
  ('e6000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-00000000000a', 'Return L1', 'Rental for the live return flow.', (select id from public.categories where slug = 'electronics'), 'rent', 500, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('e6000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-00000000000a', 'Return L2', 'Rental with a reported return, past its return day.', (select id from public.categories where slug = 'electronics'), 'rent', 400, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('e6000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-00000000000a', 'Return L3', 'Rental past its return day, no report yet.', (select id from public.categories where slug = 'electronics'), 'rent', 300, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('e6000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-00000000000a', 'Return L4', 'Sale with no return to confirm.', (select id from public.categories where slug = 'calculators'), 'sell', 900, null, 'CINEC Campus', 'Good', 'approved', '{}');

-- Handed-over rentals that started in the past cannot be created through
-- submit_request, so they are written with the triggers off, exactly as rows
-- that were handed over days ago (the same pattern as overdue_rentals).
set local session_replication_role = replica;

insert into public.requests (
  listing_id, requester_id, owner_id, request_type, status, start_date, end_date,
  decided_at, agreed_terms, agreed_price, rental_days,
  owner_handover_confirmed_at, requester_handover_confirmed_at, handed_over_at,
  owner_return_confirmed_at, requester_return_confirmed_at, completed_at,
  cancelled_at, cancelled_by
)
values
  -- L2: handed over, return day three days ago, the customer reported it
  ('e6000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000a', 'rent', 'handed_over',
   (now() at time zone 'Asia/Colombo')::date - 10, (now() at time zone 'Asia/Colombo')::date - 3,
   now() - interval '10 days', '{"title":"Return L2"}'::jsonb, 3500, 7,
   now() - interval '10 days', now() - interval '10 days', now() - interval '10 days',
   null, now() - interval '1 day', null, null, null),
  -- L3: handed over, return day three days ago, nobody reported anything
  ('e6000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000a', 'rent', 'handed_over',
   (now() at time zone 'Asia/Colombo')::date - 10, (now() at time zone 'Asia/Colombo')::date - 3,
   now() - interval '10 days', '{"title":"Return L3"}'::jsonb, 2100, 7,
   now() - interval '10 days', now() - interval '10 days', now() - interval '10 days',
   null, null, null, null, null);

set local session_replication_role = origin;

-- ===== The grants =====

select is(
  (select has_function_privilege('anon', 'public.confirm_return(uuid)', 'EXECUTE')),
  false,
  'An anonymous caller cannot execute confirm_return'
);

-- ===== The live rental: customer reports, owner confirms receipt =====

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.submit_request(
     'e6000000-0000-4000-8000-000000000001',
     (now() at time zone 'Asia/Colombo')::date + 5,
     (now() at time zone 'Asia/Colombo')::date + 7
   ) ->> 'status'),
  'pending',
  'User B rents L1'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000001'
         and requester_id = 'd0000000-0000-4000-8000-00000000000b'),
     'accepted', null
   ) ->> 'status'),
  'accepted',
  'The owner accepts L1'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000001'
         and requester_id = 'd0000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'accepted',
  'The customer confirms receiving the item'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_handover(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000001'
         and requester_id = 'd0000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'handed_over',
  'The rental is handed over when both confirmed'
);

-- The outsider cannot read the request row under RLS, so the id is stashed
-- in a session setting while a permitted role reads it.
reset role;
select set_config(
  'vikka.req_l1',
  (select id::text from public.requests
    where listing_id = 'e6000000-0000-4000-8000-000000000001'),
  false
);

-- The owner may not confirm receipt before the customer reported the return.
select throws_ok(
  $sql$select public.confirm_return(current_setting('vikka.req_l1')::uuid)$sql$,
  '22023',
  'The customer has not reported the return yet',
  'The owner cannot confirm the return before the customer reported it'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000001'
         and requester_id = 'd0000000-0000-4000-8000-00000000000b')
   ) ->> 'status'),
  'handed_over',
  'The customer reports the return; the rental does not complete on this click'
);

-- The owner was told: exactly one notification, and a repeated click adds none.
-- (public.notifications has no table policy; read through the RPC, which is
-- scoped to the caller, so this runs as the owner.)
reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int
     from public.list_my_notifications()
    where kind = 'return_reported'
      and request_id = current_setting('vikka.req_l1')::uuid),
  1,
  'The owner received one "return reported" notification'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.confirm_return(
         (select id from public.requests
           where listing_id = 'e6000000-0000-4000-8000-000000000001'
             and requester_id = 'd0000000-0000-4000-8000-00000000000b')
       )$sql$,
  'The customer''s repeated report is not an error'
);

select is(
  (select status from public.requests
    where listing_id = 'e6000000-0000-4000-8000-000000000001'),
  'handed_over',
  'The repeated report did not change the status'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int
     from public.list_my_notifications()
    where kind = 'return_reported'
      and request_id = current_setting('vikka.req_l1')::uuid),
  1,
  'The repeated report did not duplicate the notification'
);

-- The report alone does not release the booking.
select is(
  (select count(*)::int from public.listing_booked_ranges('e6000000-0000-4000-8000-000000000001')),
  1,
  'The reported-but-unconfirmed return still blocks the dates'
);

select is(
  (select public.confirm_return(current_setting('vikka.req_l1')::uuid) ->> 'status'),
  'completed',
  'The owner confirms receipt after checking the item; the rental completes'
);

select lives_ok(
  $sql$select public.confirm_return(current_setting('vikka.req_l1')::uuid)$sql$,
  'The owner''s repeated confirmation is not an error'
);

select is(
  (select status from public.requests
    where listing_id = 'e6000000-0000-4000-8000-000000000001'),
  'completed',
  'The repeated confirmation left the rental completed'
);

select is(
  (select count(*)::int
     from public.list_my_notifications()
    where kind = 'exchange_completed'
      and request_id = current_setting('vikka.req_l1')::uuid),
  1,
  'Completing the rental notified the owner exactly once'
);

select is(
  (select count(*)::int from public.listing_booked_ranges('e6000000-0000-4000-8000-000000000001')),
  0,
  'The completed rental released its dates'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.confirm_return(current_setting('vikka.req_l1')::uuid)$sql$,
  '42501',
  'Only the two participants can confirm the return',
  'An outsider cannot confirm the return of a completed rental'
);

-- ===== Only a rental has a return =====

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('e6000000-0000-4000-8000-000000000004')$sql$,
  'User B requests L4 (a sale)'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests
           where listing_id = 'e6000000-0000-4000-8000-000000000004'
             and requester_id = 'd0000000-0000-4000-8000-00000000000b'),
         'accepted', null
       )$sql$,
  'The owner accepts L4'
);

select throws_ok(
  $sql$select public.confirm_return(
         (select id from public.requests
           where listing_id = 'e6000000-0000-4000-8000-000000000004'
             and requester_id = 'd0000000-0000-4000-8000-00000000000b')
       )$sql$,
  '22023',
  'Only a rental has a return to confirm',
  'A sale has no return to confirm'
);

-- ===== A reported return is not an ordinary overdue rental =====

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select (is_overdue::text || '/' || coalesce(days_overdue::text, 'null'))
     from public.list_my_requests('received')
    where listing_id = 'e6000000-0000-4000-8000-000000000002'),
  'false/null',
  'A rental whose customer reported the return is not derived as overdue'
);

select is(
  (select (is_overdue::text || '/' || coalesce(days_overdue::text, 'null'))
     from public.list_my_requests('received')
    where listing_id = 'e6000000-0000-4000-8000-000000000003'),
  'true/3',
  'An ordinary handed-over rental past its return day is still overdue'
);

-- ===== The issue gate keeps the rental unresolved =====

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.report_request_issue(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000003'),
     'The owner says the item was not returned',
     'I left it at the reception as agreed.'
   ) ->> 'status'),
  'open',
  'The customer reports an issue on the overdue rental'
);

select is(
  (select status from public.requests
    where listing_id = 'e6000000-0000-4000-8000-000000000003'),
  'handed_over',
  'Reporting an issue does not complete the rental'
);

select is(
  (select count(*)::int from public.listing_booked_ranges('e6000000-0000-4000-8000-000000000003')),
  1,
  'The open issue does not release the booking'
);

select is(
  (select public.confirm_return(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000003')
   ) ->> 'status'),
  'handed_over',
  'The customer report is not blocked by the issue; it is only a report'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.confirm_return(
         (select id from public.requests
           where listing_id = 'e6000000-0000-4000-8000-000000000003')
       )$sql$,
  '22023',
  'An issue is open on this request',
  'The owner cannot confirm receipt while an issue is open'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.admin_list_request_issues('open')),
  1,
  'The admin queue shows the open issue'
);

select is(
  (select public.admin_resolve_request_issue(
     (select id from public.request_issues where status = 'open'),
     'resolved',
     'Checked at the reception desk together; the item was there all along.'
   ) ->> 'status'),
  'resolved',
  'The admin resolves the issue'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.confirm_return(
     (select id from public.requests
       where listing_id = 'e6000000-0000-4000-8000-000000000003')
   ) ->> 'status'),
  'completed',
  'After the admin handled the issue the owner can confirm the receipt'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::text || '/' || string_agg(reporter_role, ',' order by reporter_role)
     from public.my_request_issues()),
  '1/requester',
  'The customer sees their own report with its role'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"d0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.request_issues),
  0,
  'An unrelated student cannot read the issue table'
);

reset role;

select * from finish();

rollback;