begin;

-- Day 3 (03 Dec 2026) - in-app notifications (migration 20261203107000_notifications.sql).
-- Every notification is written by the trigger on requests while the real
-- request functions run, so the test drives the lifecycle, not the table.

select plan(32);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('b2000000-0000-4000-8000-00000000000a', 'note.owner@student.cinec.edu', now(), '{"full_name":"Note Owner"}'::jsonb),
  ('b2000000-0000-4000-8000-00000000000b', 'note.buyer@student.cinec.edu', now(), '{"full_name":"Note Buyer"}'::jsonb),
  ('b2000000-0000-4000-8000-00000000000c', 'note.third@student.cinec.edu', now(), '{"full_name":"Note Third"}'::jsonb);

update public.profiles set registration_no = 'TEST/NOTE/A'
where id = 'b2000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/NOTE/B'
where id = 'b2000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/NOTE/C'
where id = 'b2000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status)
values
  ('c2000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-00000000000a', 'Note lamp', 'A lamp.', (select id from public.categories where slug = 'electronics'), 'sell', 1200, null, 'Malabe', 'Good', 'approved'),
  ('c2000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-00000000000a', 'Note camera', 'A camera.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 500, 'day', 'Malabe', 'Good', 'approved'),
  ('c2000000-0000-4000-8000-000000000003', 'b2000000-0000-4000-8000-00000000000a', 'Note tripod', 'A tripod.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 300, 'day', 'Malabe', 'Good', 'approved');

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.list_my_notifications(boolean)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.my_unread_notification_count()', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.mark_notification_read(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.mark_all_notifications_read()', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.list_my_notifications(boolean)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.my_unread_notification_count()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.mark_notification_read(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.mark_all_notifications_read()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.add_notification(uuid,text,text,text,uuid,uuid)', 'EXECUTE') = false
  and has_table_privilege('authenticated', 'public.notifications', 'SELECT') = false,
  'Only a signed-in user can use notifications, and nobody can write them directly'
);

-- ===== A guest =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select * from public.list_my_notifications(false)$sql$,
  '42501',
  'A guest cannot list notifications'
);

-- ===== The buyer sends a request =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('c2000000-0000-4000-8000-000000000001', null, null, 'Is it available?')$sql$,
  'The buyer sends a request for the lamp'
);

select is(
  (select count(*)::int from public.list_my_notifications(false)),
  0,
  'The buyer is not notified about the request they sent'
);

-- ===== The owner sees the new request =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select kind || '|' || title || '|' || body
     from public.list_my_notifications(false)),
  'request_received|New request|Someone sent a request for “Note lamp”.'::text,
  'The owner is notified, without the requester''s name'
);

select is(
  (select public.my_unread_notification_count()),
  1,
  'The notification is unread'
);

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'c2000000-0000-4000-8000-000000000001'),
         'accepted', null
       )$sql$,
  'The owner accepts the request'
);

select is(
  (select count(*)::int from public.list_my_notifications(false)),
  1,
  'The owner gets no notification for their own decision'
);

select lives_ok(
  $sql$select public.confirm_handover(
         (select id from public.requests where listing_id = 'c2000000-0000-4000-8000-000000000001')
       )$sql$,
  'The owner confirms the handover'
);

select is(
  (select count(*)::int from public.list_my_notifications(false)),
  1,
  'Nothing is sent while the other participant has not confirmed'
);

-- ===== The buyer is told about the decision and the completion =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select string_agg(kind, ',' order by created_at)
     from public.list_my_notifications(false)),
  'request_accepted',
  'The buyer is notified about the acceptance'
);

select is(
  (select body from public.list_my_notifications(false) where kind = 'request_accepted'),
  'The owner accepted your request for “Note lamp”. Contact details are now available.'::text,
  'The acceptance notification names the listing'
);

select lives_ok(
  $sql$select public.confirm_handover(
         (select id from public.requests where listing_id = 'c2000000-0000-4000-8000-000000000001')
       )$sql$,
  'The buyer confirms the handover'
);

select is(
  (select string_agg(kind, ',' order by created_at)
     from public.list_my_notifications(false)),
  'request_accepted,exchange_completed',
  'The buyer is notified when the exchange is completed'
);

select is(
  (select public.my_unread_notification_count()),
  2,
  'Both notifications are unread'
);

select lives_ok(
  $sql$select public.mark_notification_read(
         (select id from public.list_my_notifications(false) where kind = 'request_accepted')
       )$sql$,
  'The buyer marks one notification as read'
);

select is(
  (select public.my_unread_notification_count()),
  1,
  'One notification stays unread'
);

select lives_ok(
  $sql$select public.mark_notification_read(
         (select id from public.list_my_notifications(false) where kind = 'request_accepted')
       )$sql$,
  'Marking the same notification again is not an error'
);

select is(
  (select count(*)::int from public.list_my_notifications(true)),
  1,
  'The unread filter returns only the unread notification'
);

-- ===== A third student cannot touch the notifications of others =====
reset role;
select set_config(
  'note.buyer_notification',
  (select id::text from public.notifications where user_id = 'b2000000-0000-4000-8000-00000000000b' limit 1),
  true
);
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.list_my_notifications(false)),
  0,
  'A third student sees no notification of other students'
);

select throws_ok(
  $sql$select public.mark_notification_read(current_setting('note.buyer_notification')::uuid)$sql$,
  'P0002',
  'A notification of another student cannot be marked as read'
);

select throws_ok(
  $sql$select count(*) from public.notifications$sql$,
  '42501',
  'The notifications table cannot be read directly'
);

-- ===== The owner marks everything as read =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.mark_all_notifications_read() ->> 'updated'),
  '2',
  'The owner marks both notifications as read'
);

select is(
  (select public.mark_all_notifications_read() ->> 'updated'),
  '0',
  'Marking everything again changes nothing'
);

select is(
  (select public.my_unread_notification_count()),
  0,
  'No notification is unread'
);

-- ===== A decline and a cancellation =====
reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.submit_request('c2000000-0000-4000-8000-000000000002', (now() at time zone 'Asia/Colombo')::date + 5, (now() at time zone 'Asia/Colombo')::date + 7, 'Two days')$sql$,
  'The third student requests the camera'
);

select lives_ok(
  $sql$select test_support.submit_request('c2000000-0000-4000-8000-000000000003', (now() at time zone 'Asia/Colombo')::date + 5, (now() at time zone 'Asia/Colombo')::date + 7, 'Two days')$sql$,
  'The third student requests the tripod'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'c2000000-0000-4000-8000-000000000002'),
         'rejected', 'Not this week'
       )$sql$,
  'The owner declines the camera request'
);

select lives_ok(
  $sql$select test_support.respond_to_request(
         (select id from public.requests where listing_id = 'c2000000-0000-4000-8000-000000000003'),
         'accepted', null
       )$sql$,
  'The owner accepts the tripod request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.cancel_request(
         (select id from public.requests where listing_id = 'c2000000-0000-4000-8000-000000000003'),
         'Found another one'
       )$sql$,
  'The requester cancels the accepted tripod request'
);

select is(
  (select string_agg(kind, ',' order by created_at)
     from public.list_my_notifications(false)),
  'request_declined,request_accepted',
  'The requester is told about the decline and the acceptance, not about their own cancellation'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"b2000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select string_agg(kind, ',' order by created_at)
     from public.list_my_notifications(false)),
  'request_received,exchange_completed,request_received,request_received,request_cancelled',
  'The owner sees the whole history, including the cancellation by the requester'
);

reset role;

select * from finish();

rollback;
