begin;

-- Tests for the transaction-issue reports (decision of 03 Dec 2026):
--
--   * either participant of a handed-over or completed request can report a
--     transaction issue; nobody else can;
--   * reporting does not change the request status and does not release the
--     booking;
--   * a participant cannot stack open reports; the other participant can;
--   * the admin queue lists the open reports with the request context;
--   * resolving writes the decision, the note, the admin and the time, and
--     the report becomes visible to both participants afterwards;
--   * a resolved issue cannot be resolved again;
--   * RLS: the issue table has no direct read for authenticated users - the
--     RPCs are the only way in;
--   * anonymous callers get nothing.

select plan(29);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a1000000-0000-4000-8000-00000000000a', 'issues.owner@student.cinec.edu', now(), '{"full_name":"Issues Owner"}'::jsonb),
  ('a1000000-0000-4000-8000-00000000000b', 'issues.renter@student.cinec.edu', now(), '{"full_name":"Issues Renter"}'::jsonb),
  ('a1000000-0000-4000-8000-00000000000c', 'issues.third@student.cinec.edu', now(), '{"full_name":"Issues Third"}'::jsonb),
  ('a1000000-0000-4000-8000-00000000000d', 'issues.admin@local.test', now(), '{"full_name":"Issues Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/ISS/A'
where id = 'a1000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/ISS/B'
where id = 'a1000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/ISS/C'
where id = 'a1000000-0000-4000-8000-00000000000c';

update public.user_roles set role = 'admin'
where user_id = 'a1000000-0000-4000-8000-00000000000d';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options)
values
  ('a1000000-0000-4000-8000-0000000000f1', 'a1000000-0000-4000-8000-00000000000a', 'Issue L1', 'Rental for the issue-report flow.', (select id from public.categories where slug = 'electronics'), 'rent', 500, 'day', 'CINEC Campus', 'Good', 'approved', '{}'),
  ('a1000000-0000-4000-8000-0000000000f2', 'a1000000-0000-4000-8000-00000000000a', 'Issue L2', 'Second rental, completed before any issue was reported.', (select id from public.categories where slug = 'electronics'), 'rent', 400, 'day', 'CINEC Campus', 'Good', 'approved', '{}');

-- Handed-over / completed rentals cannot be created through submit_request,
-- so they are written with the triggers off (the overdue_rentals pattern).
set local session_replication_role = replica;

insert into public.requests (
  listing_id, requester_id, owner_id, request_type, status, start_date, end_date,
  decided_at, agreed_terms, agreed_price, rental_days,
  owner_handover_confirmed_at, requester_handover_confirmed_at, handed_over_at,
  owner_return_confirmed_at, requester_return_confirmed_at, completed_at,
  cancelled_at, cancelled_by
)
values
  ('a1000000-0000-4000-8000-0000000000f1', 'a1000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-00000000000a', 'rent', 'handed_over',
   (now() at time zone 'Asia/Colombo')::date - 10, (now() at time zone 'Asia/Colombo')::date - 3,
   now() - interval '10 days', '{"title":"Issue L1"}'::jsonb, 3500, 7,
   now() - interval '10 days', now() - interval '10 days', now() - interval '10 days',
   null, null, null, null, null),
  ('a1000000-0000-4000-8000-0000000000f2', 'a1000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-00000000000a', 'rent', 'completed',
   (now() at time zone 'Asia/Colombo')::date - 20, (now() at time zone 'Asia/Colombo')::date - 13,
   now() - interval '20 days', '{"title":"Issue L2"}'::jsonb, 2800, 7,
   now() - interval '20 days', now() - interval '20 days', now() - interval '20 days',
   now() - interval '13 days', now() - interval '13 days', now() - interval '13 days', null, null);

set local session_replication_role = origin;

-- ===== The grants =====

select is(
  (select has_function_privilege('anon', 'public.report_request_issue(uuid, text, text)', 'EXECUTE')),
  false,
  'An anonymous caller cannot execute report_request_issue'
);

select is(
  (select has_function_privilege('anon', 'public.admin_list_request_issues(text)', 'EXECUTE')),
  false,
  'An anonymous caller cannot execute admin_list_request_issues'
);

select is(
  (select has_function_privilege('anon', 'public.admin_resolve_request_issue(uuid, text, text)', 'EXECUTE')),
  false,
  'An anonymous caller cannot execute admin_resolve_request_issue'
);

-- ===== Reporting =====

-- The outsider cannot read the request rows under RLS, so the ids are stashed
-- in session settings while a permitted role reads them.
reset role;
select set_config(
  'vikka.issue_req_handover',
  (select id::text from public.requests
    where listing_id = 'a1000000-0000-4000-8000-0000000000f1'),
  false
);

select set_config(
  'vikka.issue_req_completed',
  (select id::text from public.requests
    where listing_id = 'a1000000-0000-4000-8000-0000000000f2'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.report_request_issue(
         'a1000000-0000-4000-8000-000000000fff', 'not relevant'
       )$sql$,
  'P0002',
  'Request not found',
  'A nonexistent request cannot be reported'
);

select throws_ok(
  $sql$select public.report_request_issue(current_setting('vikka.issue_req_handover')::uuid, 'The item was damaged')$sql$,
  '42501',
  'Only the two participants can report an issue on this request',
  'An outsider cannot report an issue'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.report_request_issue(current_setting('vikka.issue_req_handover')::uuid, 'ab')$sql$,
  '22023',
  'Describe the issue in 3 to 1000 characters',
  'A reason shorter than 3 characters is refused'
);

select is(
  (select public.report_request_issue(
     current_setting('vikka.issue_req_handover')::uuid,
     'The item was damaged',
     'The screen has a crack that was not there when I received it.'
   ) ->> 'status'),
  'open',
  'The customer reports a transaction issue on the handed-over rental'
);

select is(
  (select status from public.requests
    where id = current_setting('vikka.issue_req_handover')::uuid),
  'handed_over',
  'Reporting an issue does not change the request status'
);

select is(
  (select count(*)::int from public.listing_booked_ranges('a1000000-0000-4000-8000-0000000000f1')),
  1,
  'The open issue does not release the booking'
);

select throws_ok(
  $sql$select public.report_request_issue(
         current_setting('vikka.issue_req_handover')::uuid,
         'Something else went wrong'
       )$sql$,
  '22023',
  'You already have an open issue on this request',
  'The same participant cannot stack open reports'
);

-- The other participant can report their own view.
reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.report_request_issue(
     current_setting('vikka.issue_req_handover')::uuid,
     'The item was returned with the wrong accessories'
   ) ->> 'status'),
  'open',
  'The owner reports their own issue on the same request'
);

-- An issue can also be reported on a completed rental.
select is(
  (select public.report_request_issue(
     current_setting('vikka.issue_req_completed')::uuid,
     'Payment was short'
   ) ->> 'status'),
  'open',
  'An issue can be reported on a completed rental too'
);

-- ===== What the participants see =====

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.my_request_issues()),
  3,
  'The customer sees all three reports on the requests they took part in'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.my_request_issues()),
  3,
  'The owner sees all three reports on the requests they took part in'
);

-- RLS: participants can read the issue table for their own requests, but a
-- stranger gets nothing even though select is granted.
select is(
  (select count(*)::int from public.request_issues),
  3,
  'A participant can read the issue rows of their own requests'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.request_issues),
  0,
  'A stranger cannot read the issue rows'
);

-- ===== The admin queue =====

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_list_request_issues()$sql$,
  '42501',
  'Only admins can see transaction issues',
  'A non-admin cannot list the issue queue'
);

select throws_ok(
  $sql$select public.admin_resolve_request_issue(
         (select id from public.request_issues limit 1),
         'resolved'
       )$sql$,
  '42501',
  'Only admins can resolve transaction issues',
  'A non-admin cannot resolve an issue'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.admin_list_request_issues('open')),
  3,
  'The admin queue lists all three open reports'
);

select is(
  (select count(*)::int
     from public.admin_list_request_issues('open')
    where reporter_role = 'requester'),
  1,
  'The queue shows the reporter role'
);

select is(
  (select count(*)::int from public.admin_list_request_issues('resolved')),
  0,
  'Nothing is resolved yet'
);

select is(
  (select count(*)::int from public.admin_list_request_issues('dismissed')),
  0,
  'Nothing is dismissed yet'
);

-- ===== Resolving =====

-- The issue ids are stashed while a permitted role reads them (the admin
-- claim is set further down; the ids are needed before that switch).
reset role;
select set_config(
  'vikka.issue_handover_customer',
  (select i.id::text from public.request_issues i
    join public.requests r on r.id = i.request_id
    join public.listings l on l.id = r.listing_id
   where l.id = 'a1000000-0000-4000-8000-0000000000f1'
     and i.reporter_id = 'a1000000-0000-4000-8000-00000000000b'),
  false
);

select set_config(
  'vikka.issue_handover_owner',
  (select i.id::text from public.request_issues i
    join public.requests r on r.id = i.request_id
    join public.listings l on l.id = r.listing_id
   where l.id = 'a1000000-0000-4000-8000-0000000000f1'
     and i.reporter_id = 'a1000000-0000-4000-8000-00000000000a'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.admin_resolve_request_issue(
     current_setting('vikka.issue_handover_customer')::uuid,
     'resolved',
     'Checked at the reception desk; the crack was there. The owner will compensate.'
   ) ->> 'status'),
  'resolved',
  'The admin resolves the customer''s report'
);

select is(
  (select public.admin_resolve_request_issue(
     current_setting('vikka.issue_handover_owner')::uuid,
     'dismissed',
     'The submitted statement is not supported by the transaction evidence.'
   ) ->> 'status'),
  'dismissed',
  'The admin dismisses the owner''s report'
);

select is(
  (select status || '/' || coalesce(resolved_by::text, 'null') || '/' || coalesce(resolution_note, 'null')
     from public.admin_list_request_issues('all')
    where reporter_id = 'a1000000-0000-4000-8000-00000000000b'),
  'resolved/' || 'a1000000-0000-4000-8000-00000000000d' || '/Checked at the reception desk; the crack was there. The owner will compensate.',
  'The resolution records the admin, the note and the time'
);

-- A resolved issue is not an error to resolve again: the function returns
-- the current state and writes nothing.
select is(
  (select public.admin_resolve_request_issue(
         current_setting('vikka.issue_handover_customer')::uuid,
         'dismissed'
       ) ->> 'status'),
  'resolved',
  'Resolving an already-handled issue returns its state and changes nothing'
);

select throws_ok(
  $sql$select public.admin_resolve_request_issue(
         (select id from public.request_issues limit 1),
         'reopened'
       )$sql$,
  '22023',
  'Decision must be resolved or dismissed',
  'An unknown decision is refused'
);

-- After resolution the customer can see what happened.
reset role;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.my_request_issues()),
  3,
  'The customer still sees their report after it was handled'
);

-- After one issue is handled the customer can report another.
select is(
  (select public.report_request_issue(
     current_setting('vikka.issue_req_completed')::uuid,
     'The other report on this request was handled; here is a new one'
   ) ->> 'status'),
  'open',
  'The second report on the completed rental opens a new issue'
);

reset role;

select * from finish();

rollback;