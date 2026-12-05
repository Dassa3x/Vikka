begin;

-- Day 3 (03 Dec 2026) - overdue rentals (migration 20261203104000_overdue_rentals.sql).

select plan(14);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('af000000-0000-4000-8000-00000000000a', 'overdue.owner@student.cinec.edu', now(), '{"full_name":"Overdue Owner"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000b', 'overdue.renter@student.cinec.edu', now(), '{"full_name":"Overdue Renter"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000c', 'overdue.third@student.cinec.edu', now(), '{"full_name":"Overdue Third"}'::jsonb);

update public.profiles set registration_no = 'TEST/OVERDUE/A'
where id = 'af000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/OVERDUE/B'
where id = 'af000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/OVERDUE/C'
where id = 'af000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status)
select
  ('bf000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  'af000000-0000-4000-8000-00000000000a',
  'Overdue camera ' || n,
  'A camera.',
  (select id from public.categories where slug = 'cameras-accessories'),
  'rent',
  500,
  'day',
  'CINEC Campus',
  'Good',
  'approved'
from generate_series(1, 6) as n;

-- Rentals that started in the past cannot be created through submit_request
-- (the pickup day may not be in the past), so they are written with the
-- triggers off, exactly as rows that were handed over days ago.
set local session_replication_role = replica;

insert into public.requests (
  listing_id, requester_id, owner_id, request_type, status, start_date, end_date,
  decided_at, agreed_terms, agreed_price, rental_days,
  owner_handover_confirmed_at, requester_handover_confirmed_at, handed_over_at,
  owner_return_confirmed_at, requester_return_confirmed_at, completed_at,
  cancelled_at, cancelled_by
)
values
  -- 1: handed over, return day three days ago
  ('bf000000-0000-4000-8000-000000000001', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'handed_over',
   (now() at time zone 'Asia/Colombo')::date - 10, (now() at time zone 'Asia/Colombo')::date - 3,
   now() - interval '10 days', '{"title":"Overdue camera 1"}'::jsonb, 3500, 7,
   now() - interval '10 days', now() - interval '10 days', now() - interval '10 days',
   null, null, null, null, null),
  -- 2: handed over, return day in two days
  ('bf000000-0000-4000-8000-000000000002', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'handed_over',
   (now() at time zone 'Asia/Colombo')::date - 1, (now() at time zone 'Asia/Colombo')::date + 2,
   now() - interval '1 day', '{"title":"Overdue camera 2"}'::jsonb, 1500, 3,
   now() - interval '1 day', now() - interval '1 day', now() - interval '1 day',
   null, null, null, null, null),
  -- 3: handed over, return day is today
  ('bf000000-0000-4000-8000-000000000003', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'handed_over',
   (now() at time zone 'Asia/Colombo')::date - 2, (now() at time zone 'Asia/Colombo')::date,
   now() - interval '2 days', '{"title":"Overdue camera 3"}'::jsonb, 1000, 2,
   now() - interval '2 days', now() - interval '2 days', now() - interval '2 days',
   null, null, null, null, null),
  -- 4: returned five days ago
  ('bf000000-0000-4000-8000-000000000004', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'completed',
   (now() at time zone 'Asia/Colombo')::date - 8, (now() at time zone 'Asia/Colombo')::date - 5,
   now() - interval '8 days', '{"title":"Overdue camera 4"}'::jsonb, 1500, 3,
   now() - interval '8 days', now() - interval '8 days', now() - interval '8 days',
   now() - interval '5 days', now() - interval '5 days', now() - interval '5 days',
   null, null),
  -- 5: accepted, never handed over, pickup day in the past
  ('bf000000-0000-4000-8000-000000000005', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'accepted',
   (now() at time zone 'Asia/Colombo')::date - 4, (now() at time zone 'Asia/Colombo')::date - 1,
   now() - interval '4 days', '{"title":"Overdue camera 5"}'::jsonb, 1500, 3,
   null, null, null, null, null, null, null, null),
  -- 6: cancelled
  ('bf000000-0000-4000-8000-000000000006', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'rent', 'cancelled',
   (now() at time zone 'Asia/Colombo')::date - 6, (now() at time zone 'Asia/Colombo')::date - 2,
   now() - interval '6 days', '{"title":"Overdue camera 6"}'::jsonb, 2000, 4,
   null, null, null, null, null, null,
   now() - interval '5 days', 'af000000-0000-4000-8000-00000000000a');

set local session_replication_role = origin;

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.list_my_requests(text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.list_my_requests(text)', 'EXECUTE'),
  'Only a signed-in user can list requests'
);

-- ===== A guest =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select * from public.list_my_requests('all')$sql$,
  '42501',
  'A guest cannot list requests'
);

-- ===== The renter =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select is_overdue::text || '|' || coalesce(days_overdue::text, 'none')
     from public.list_my_requests('sent')
     where listing_id = 'bf000000-0000-4000-8000-000000000001'),
  'true|3',
  'A handed-over rental whose return day was three days ago is overdue by three days'
);

select is(
  (select is_overdue::text || '|' || coalesce(days_overdue::text, 'none')
     from public.list_my_requests('sent')
     where listing_id = 'bf000000-0000-4000-8000-000000000002'),
  'false|none',
  'A rental whose return day is in the future is not overdue'
);

select is(
  (select is_overdue::text || '|' || coalesce(days_overdue::text, 'none')
     from public.list_my_requests('sent')
     where listing_id = 'bf000000-0000-4000-8000-000000000003'),
  'false|none',
  'A rental due back today is not overdue yet'
);

select is(
  (select is_overdue::text || '|' || coalesce(days_overdue::text, 'none')
     from public.list_my_requests('sent')
     where listing_id = 'bf000000-0000-4000-8000-000000000004'),
  'false|none',
  'A returned rental is not overdue, however late it was'
);

select is(
  (select is_overdue::text || '|' || coalesce(days_overdue::text, 'none')
     from public.list_my_requests('sent')
     where listing_id = 'bf000000-0000-4000-8000-000000000005'),
  'false|none',
  'A rental that was never handed over is not overdue'
);

select is(
  (select is_overdue::text || '|' || coalesce(days_overdue::text, 'none')
     from public.list_my_requests('sent')
     where listing_id = 'bf000000-0000-4000-8000-000000000006'),
  'false|none',
  'A cancelled rental is not overdue'
);

select is(
  (select count(*)::int from public.list_my_requests('all') where is_overdue),
  1,
  'Exactly one request of the renter is overdue'
);

select throws_ok(
  $sql$select * from public.list_my_requests('everything')$sql$,
  '22023',
  'An unknown direction is still refused'
);

-- ===== The owner =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int || '|' || count(*) filter (where is_overdue)::int
     from public.list_my_requests('received')),
  '6|1',
  'The owner sees the same six requests and the same overdue one'
);

select is(
  (select listing_title || '|' || status || '|' || end_date::text
     from public.list_my_requests('received') where is_overdue),
  'Overdue camera 1|handed_over|' || ((now() at time zone 'Asia/Colombo')::date - 3)::text,
  'The overdue report names the listing, the status and the return day'
);

select is(
  (select count(*)::int from public.list_my_requests('sent')),
  0,
  'The owner has sent no request'
);

-- ===== A third student =====
reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.list_my_requests('all')),
  0,
  'A student who is not a participant sees nothing'
);

reset role;

select * from finish();

rollback;
