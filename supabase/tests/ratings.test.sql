begin;

-- Day 3 (03 Dec 2026) - ratings (migration 20261203105000_ratings.sql).

select plan(30);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('b0000000-0000-4000-8000-00000000000a', 'rating.owner@student.cinec.edu', now(), '{"full_name":"Rating Owner"}'::jsonb),
  ('b0000000-0000-4000-8000-00000000000b', 'rating.renter@student.cinec.edu', now(), '{"full_name":"Rating Renter"}'::jsonb),
  ('b0000000-0000-4000-8000-00000000000c', 'rating.third@student.cinec.edu', now(), '{"full_name":"Rating Third"}'::jsonb),
  ('b0000000-0000-4000-8000-00000000000d', 'rating.admin@local.test', now(), '{"full_name":"Rating Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/RATING/A'
where id = 'b0000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/RATING/B'
where id = 'b0000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/RATING/C'
where id = 'b0000000-0000-4000-8000-00000000000c';

update public.user_roles set role = 'admin'
where user_id = 'b0000000-0000-4000-8000-00000000000d';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status)
select
  ('c0000000-0000-4000-8000-00000000000' || n)::uuid,
  'b0000000-0000-4000-8000-00000000000a',
  'Rating item ' || n,
  'An item.',
  (select id from public.categories where slug = 'electronics'),
  case when n = 2 then 'rent' else 'sell' end,
  1000,
  case when n = 2 then 'day' else null end,
  'Malabe',
  'Good',
  'approved'
from generate_series(1, 6) as n;

-- Requests are written with the triggers off so that completed and cancelled
-- rows exist without replaying the whole lifecycle.
set local session_replication_role = replica;

insert into public.requests (
  id, listing_id, requester_id, owner_id, request_type, status, start_date, end_date,
  decided_at, agreed_terms, agreed_price, rental_days,
  owner_handover_confirmed_at, requester_handover_confirmed_at, handed_over_at,
  owner_return_confirmed_at, requester_return_confirmed_at, completed_at,
  cancelled_at, cancelled_by
)
values
  -- 1: completed sale
  ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000a', 'sell', 'completed',
   null, null, now() - interval '3 days', '{"title":"Rating item 1"}'::jsonb, 1000, null,
   now() - interval '2 days', now() - interval '2 days', now() - interval '2 days',
   null, null, now() - interval '2 days', null, null),
  -- 2: completed rental
  ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000a', 'rent', 'completed',
   (now() at time zone 'Asia/Colombo')::date - 6, (now() at time zone 'Asia/Colombo')::date - 3,
   now() - interval '6 days', '{"title":"Rating item 2"}'::jsonb, 3000, 3,
   now() - interval '6 days', now() - interval '6 days', now() - interval '6 days',
   now() - interval '3 days', now() - interval '3 days', now() - interval '3 days', null, null),
  -- 3: handed over, not returned yet
  ('d0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000a', 'sell', 'handed_over',
   null, null, now() - interval '1 day', '{"title":"Rating item 3"}'::jsonb, 1000, null,
   now() - interval '1 day', now() - interval '1 day', now() - interval '1 day',
   null, null, null, null, null),
  -- 4: accepted
  ('d0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000a', 'sell', 'accepted',
   null, null, now() - interval '1 day', '{"title":"Rating item 4"}'::jsonb, 1000, null,
   null, null, null, null, null, null, null, null),
  -- 5: cancelled
  ('d0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000a', 'sell', 'cancelled',
   null, null, now() - interval '1 day', '{"title":"Rating item 5"}'::jsonb, 1000, null,
   null, null, null, null, null, null,
   now() - interval '1 day', 'b0000000-0000-4000-8000-00000000000b'),
  -- 6: completed sale between two other students
  ('d0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-00000000000c', 'b0000000-0000-4000-8000-00000000000a', 'sell', 'completed',
   null, null, now() - interval '3 days', '{"title":"Rating item 6"}'::jsonb, 1000, null,
   now() - interval '2 days', now() - interval '2 days', now() - interval '2 days',
   null, null, now() - interval '2 days', null, null);

set local session_replication_role = origin;

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.submit_rating(uuid,integer,text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.list_my_ratings(text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.submit_rating(uuid,integer,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_my_ratings(text)', 'EXECUTE')
  and has_function_privilege('anon', 'public.listing_rating_summary(uuid)', 'EXECUTE'),
  'A guest cannot rate or read ratings, but can read the public summary'
);

select is(
  (select has_table_privilege('authenticated', 'public.ratings', 'INSERT')
     or has_table_privilege('authenticated', 'public.ratings', 'UPDATE')
     or has_table_privilege('authenticated', 'public.ratings', 'DELETE')),
  false,
  'No signed-in user can write to ratings directly'
);

-- ===== A guest =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000001', 5, 'Great')$sql$,
  '42501',
  'A guest cannot rate'
);

select is(
  (select count(*)::int from public.listing_rating_summary('c0000000-0000-4000-8000-000000000001')),
  1,
  'The summary of a published listing is readable by a guest'
);

-- ===== The requester rates the owner =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000001', 5, '  Exactly as described  ')$sql$,
  'The requester rates a completed request'
);

select is(
  (select ratee_id::text || '|' || score || '|' || comment
     from public.ratings where request_id = 'd0000000-0000-4000-8000-000000000001'
       and rater_id = 'b0000000-0000-4000-8000-00000000000b'),
  'b0000000-0000-4000-8000-00000000000a|5|Exactly as described'::text,
  'The rating is stored for the other participant with the trimmed comment'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000001', 4, 'Again')$sql$,
  '23505',
  'A second rating by the same participant is refused'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000002', 0, 'Too low')$sql$,
  '22023',
  'A score below 1 is refused'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000002', 6, 'Too high')$sql$,
  '22023',
  'A score above 5 is refused'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000002', 4, repeat('x', 501))$sql$,
  '22023',
  'A comment longer than 500 characters is refused'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000003', 4, 'Not returned yet')$sql$,
  '22023',
  'A handed-over request that is not completed cannot be rated'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000004', 4, 'Not handed over')$sql$,
  '22023',
  'An accepted request cannot be rated'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000005', 4, 'Cancelled')$sql$,
  '22023',
  'A cancelled request cannot be rated'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000006', 4, 'Not mine')$sql$,
  '42501',
  'A student who is not a participant cannot rate the request'
);

select throws_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-0000000000ff', 4, 'Missing')$sql$,
  '42501',
  'A request that does not exist cannot be rated'
);

select lives_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000002', 4, null)$sql$,
  'A rating without a comment is allowed'
);

-- A direct write is refused or changes nothing.
do $$
begin
  begin
    update public.ratings set score = 1;
  exception when others then
    null;
  end;
end;
$$;

select is(
  (select score::int from public.ratings where request_id = 'd0000000-0000-4000-8000-000000000001'),
  5,
  'A rating cannot be changed by a direct table update'
);

select is(
  (select count(*)::int from public.ratings),
  2,
  'A participant sees only the ratings they gave or received'
);

select is(
  (select listing_title || '|' || rater_name || '|' || score
     from public.list_my_ratings('given') where request_id = 'd0000000-0000-4000-8000-000000000001'),
  'Rating item 1|Rating Renter|5'::text,
  'A given rating shows the listing, the rater and the score'
);

-- ===== The owner rates back =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.submit_rating('d0000000-0000-4000-8000-000000000001', 3, 'Paid on time')$sql$,
  'The other participant rates the same request'
);

select is(
  (select count(*)::int || '|' || string_agg(rater_name || ' ' || score, ',' order by rater_name)
     from public.list_my_ratings('received')
     where request_id = 'd0000000-0000-4000-8000-000000000001'),
  '1|Rating Renter 5'::text,
  'The owner sees the rating they received, with the rater name'
);

select throws_ok(
  $sql$select * from public.list_my_ratings('everything')$sql$,
  '22023',
  'An unknown direction is refused'
);

select is(
  (select count(*)::int from public.list_my_ratings('all')),
  3,
  'The owner sees every rating they gave or received and none of other students'
);

select is(
  (select average_score::text || '|' || rating_count
     from public.listing_rating_summary('c0000000-0000-4000-8000-000000000001')),
  '4.5|2',
  'The summary of a listing is the average and the count of every rating of its seller'
);

-- ===== A third student =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.ratings),
  0,
  'A student who was not part of a request sees no rating row'
);

select is(
  (select count(*)::int from public.list_my_ratings('all')),
  0,
  'A student with no rating sees an empty list'
);

select is(
  (select average_score::text || '|' || rating_count
     from public.listing_rating_summary('c0000000-0000-4000-8000-000000000006')),
  '4.5|2',
  'The summary is readable by any signed-in student'
);

-- ===== Deleting a listing with ratings =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'c0000000-0000-4000-8000-000000000001'$sql$,
  'The owner deactivates the rated listing'
);

select lives_ok(
  $sql$delete from public.listings where id = 'c0000000-0000-4000-8000-000000000001'$sql$,
  'A direct DELETE is filtered when ratings and request history depend on the listing'
);

select is(
  (select count(*)::int from public.listings where id = 'c0000000-0000-4000-8000-000000000001'),
  1,
  'A listing with requests and ratings cannot be deleted'
);

reset role;

select * from finish();

rollback;
