begin;

select plan(19);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('d2000000-0000-4000-8000-00000000000a', 'email.owner@student.cinec.edu', now(), '{"full_name":"Email Owner"}'::jsonb),
  ('d2000000-0000-4000-8000-00000000000b', 'email.customer@student.cinec.edu', now(), '{"full_name":"Email Customer"}'::jsonb);

update public.profiles set registration_no = 'TEST/EMAIL/A'
where id = 'd2000000-0000-4000-8000-00000000000a';
update public.profiles set registration_no = 'TEST/EMAIL/B'
where id = 'd2000000-0000-4000-8000-00000000000b';

insert into public.listings (
  id, seller_id, title, description, category_id, listing_type, price,
  price_period, location, condition, status
)
values (
  'e2000000-0000-4000-8000-000000000001',
  'd2000000-0000-4000-8000-00000000000a',
  'Email test camera', 'A private test listing.',
  (select id from public.categories where slug = 'cameras-accessories'),
  'rent', 500, 'day', 'Malabe', 'Good', 'approved'
);

insert into public.listings (
  id, seller_id, title, description, category_id, listing_type, price,
  price_period, location, condition, status
)
values (
  'e2000000-0000-4000-8000-000000000002',
  'd2000000-0000-4000-8000-00000000000a',
  'Email test sale', 'A private test sale listing.',
  (select id from public.categories where slug = 'electronics'),
  'sell', 1200, null, 'Malabe', 'Good', 'approved'
);

-- The delivery ledger is not a client-readable table. Its only supported
-- access path is the narrow, service-role-only claim/finalize RPC pair.
select ok(
  has_table_privilege('anon', 'public.marketplace_request_email_deliveries', 'SELECT') is false
  and has_table_privilege('authenticated', 'public.marketplace_request_email_deliveries', 'SELECT') is false
  and has_table_privilege('service_role', 'public.marketplace_request_email_deliveries', 'SELECT') is false,
  'No API role can read delivery rows directly'
);

select ok(
  has_function_privilege('anon', 'public.claim_marketplace_request_email(uuid,text,uuid)', 'EXECUTE') is false
  and has_function_privilege('authenticated', 'public.claim_marketplace_request_email(uuid,text,uuid)', 'EXECUTE') is false
  and has_function_privilege('service_role', 'public.claim_marketplace_request_email(uuid,text,uuid)', 'EXECUTE'),
  'Only the server service role can claim email deliveries'
);

select ok(
  has_function_privilege('anon', 'public.finish_marketplace_request_email(uuid,text,uuid,boolean)', 'EXECUTE') is false
  and has_function_privilege('authenticated', 'public.finish_marketplace_request_email(uuid,text,uuid,boolean)', 'EXECUTE') is false
  and has_function_privilege('service_role', 'public.finish_marketplace_request_email(uuid,text,uuid,boolean)', 'EXECUTE'),
  'Only the server service role can finalize email deliveries'
);

-- Use the actual request RPC so the trigger-built listing snapshot and actor
-- identity are covered too.
select set_config(
  'request.jwt.claims',
  '{"sub":"d2000000-0000-4000-8000-00000000000b","role":"authenticated"}',
  true
);
set local role authenticated;
select lives_ok(
  $sql$select test_support.submit_request(
    'e2000000-0000-4000-8000-000000000001',
    (now() at time zone 'Asia/Colombo')::date + 2,
    (now() at time zone 'Asia/Colombo')::date + 4,
    'Can I collect after lectures?'
  )$sql$,
  'The customer sends a rental request through the supported request RPC'
);
reset role;

select set_config(
  'vikka.email_request_id',
  (select id::text from public.requests where listing_id = 'e2000000-0000-4000-8000-000000000001'),
  true
);

select is(
  (select request_type || '|' || status from public.requests where id = current_setting('vikka.email_request_id')::uuid),
  'rent|pending',
  'The email fixture is a pending rental request'
);

select throws_ok(
  $sql$select public.claim_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_submitted',
    'd2000000-0000-4000-8000-00000000000a'
  )$sql$,
  '42501',
  'Only the requester can send a request confirmation email',
  'The owner cannot claim the customer''s submission email'
);

select throws_ok(
  $sql$select public.claim_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_accepted',
    'd2000000-0000-4000-8000-00000000000b'
  )$sql$,
  '22023',
  'Unsupported marketplace email event',
  'Acceptance and decline emails are not sent by this feature'
);

set local role service_role;
select set_config(
  'vikka.email_claim_response',
  public.claim_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_submitted',
    'd2000000-0000-4000-8000-00000000000b'
  )::text,
  true
);
reset role;

select ok(
  (current_setting('vikka.email_claim_response')::jsonb ->> 'claimed') = 'true',
  'The authenticated requester can be claimed by the server once'
);

select ok(
  current_setting('vikka.email_claim_response')::jsonb #>> '{payload,recipient_email}'
    = 'email.customer@student.cinec.edu'
  and current_setting('vikka.email_claim_response')::jsonb #>> '{payload,listing_title}'
    = 'Email test camera'
  and current_setting('vikka.email_claim_response')::jsonb #>> '{payload,listing_type}'
    = 'rent',
  'The private payload targets the requester and carries listing details'
);

set local role service_role;
select is(
  public.finish_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_submitted',
    (current_setting('vikka.email_claim_response')::jsonb ->> 'claim_token')::uuid,
    true
  ),
  true,
  'The service can mark a successfully sent request email'
);
reset role;

set local role service_role;
select set_config(
  'vikka.email_duplicate_response',
  public.claim_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_submitted',
    'd2000000-0000-4000-8000-00000000000b'
  )::text,
  true
);
reset role;
select is(
  current_setting('vikka.email_duplicate_response')::jsonb ->> 'reason',
  'already_sent',
  'A repeated claim does not send a duplicate email'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"d2000000-0000-4000-8000-00000000000b","role":"authenticated"}',
  true
);
set local role authenticated;
select lives_ok(
  $sql$select public.cancel_request(
    current_setting('vikka.email_request_id')::uuid,
    'My plans changed'
  )$sql$,
  'The requester cancels the pending request through the supported lifecycle RPC'
);
reset role;

set local role service_role;
select set_config(
  'vikka.email_cancel_response',
  public.claim_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_cancelled',
    'd2000000-0000-4000-8000-00000000000b'
  )::text,
  true
);
reset role;

select ok(
  (current_setting('vikka.email_cancel_response')::jsonb ->> 'claimed') = 'true'
  and current_setting('vikka.email_cancel_response')::jsonb #>> '{payload,cancelled_by_requester}' = 'true'
  and current_setting('vikka.email_cancel_response')::jsonb #>> '{payload,cancellation_reason}' = 'My plans changed',
  'The cancellation email payload records the customer, actor and reason'
);

set local role service_role;
select is(
  public.finish_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_cancelled',
    (current_setting('vikka.email_cancel_response')::jsonb ->> 'claim_token')::uuid,
    false
  ),
  true,
  'A failed cancellation email releases its claim for a safe retry'
);
reset role;

set local role service_role;
select set_config(
  'vikka.email_retry_response',
  public.claim_marketplace_request_email(
    current_setting('vikka.email_request_id')::uuid,
    'request_cancelled',
    'd2000000-0000-4000-8000-00000000000b'
  )::text,
  true
);
reset role;
select ok(
  (current_setting('vikka.email_retry_response')::jsonb ->> 'claimed') = 'true',
  'A failed email delivery can be retried once by the original actor'
);

-- An owner may cancel an accepted request, but the cancellation email still
-- goes only to the customer/requester, not to the owner who initiated it.
select set_config(
  'request.jwt.claims',
  '{"sub":"d2000000-0000-4000-8000-00000000000b","role":"authenticated"}',
  true
);
set local role authenticated;
select lives_ok(
  $sql$select test_support.submit_request(
    'e2000000-0000-4000-8000-000000000002', null, null, 'Is the sale item still available?'
  )$sql$,
  'The customer submits a sale request'
);
reset role;
select set_config(
  'vikka.email_owner_cancel_request_id',
  (select id::text from public.requests where listing_id = 'e2000000-0000-4000-8000-000000000002'),
  true
);

select set_config(
  'request.jwt.claims',
  '{"sub":"d2000000-0000-4000-8000-00000000000a","role":"authenticated"}',
  true
);
set local role authenticated;
select lives_ok(
  $sql$select test_support.respond_to_request(
    current_setting('vikka.email_owner_cancel_request_id')::uuid,
    'accepted', null
  )$sql$,
  'The listing owner accepts the sale request'
);
select lives_ok(
  $sql$select public.cancel_request(
    current_setting('vikka.email_owner_cancel_request_id')::uuid,
    'The item is no longer available'
  )$sql$,
  'The owner cancels the accepted request'
);
reset role;

set local role service_role;
select set_config(
  'vikka.email_owner_cancel_response',
  public.claim_marketplace_request_email(
    current_setting('vikka.email_owner_cancel_request_id')::uuid,
    'request_cancelled',
    'd2000000-0000-4000-8000-00000000000a'
  )::text,
  true
);
reset role;
select ok(
  (current_setting('vikka.email_owner_cancel_response')::jsonb ->> 'claimed') = 'true'
  and current_setting('vikka.email_owner_cancel_response')::jsonb #>> '{payload,recipient_email}'
    = 'email.customer@student.cinec.edu'
  and current_setting('vikka.email_owner_cancel_response')::jsonb #>> '{payload,cancelled_by_requester}' = 'false',
  'An owner-initiated cancellation still emails only the requester'
);

select * from finish();
rollback;
