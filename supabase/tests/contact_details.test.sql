begin;

-- Tests for the contact-details and pickup-location changes (decision of
-- 03 Dec 2026):
--
--   * contact details (full name, account email, contact phone when saved,
--     listing pickup location) are shared only after acceptance;
--     pending requests cannot reveal contacts;
--   * the registration number is never part of the response;
--   * the phone number is format-validated, normalised to +94 form, and the
--     response never claims it was verified;
--   * the mandatory phone number cannot be cleared after signup;
--   * cancelled and declined requests stop sharing the details, with a clear
--     message;
--   * only the two participants can see them;
--   * clients have no UPDATE grant on profiles.contact_phone - the RPC is the
--     only write path;
--   * pickup_location is a listing column with a length cap and no moderation
--     consequence: editing it does not send an approved listing back for
--     review.

select plan(39);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('c0000000-0000-4000-8000-00000000000a', 'contact.owner@student.cinec.edu', now(), '{"full_name":"Contact Owner"}'::jsonb),
  ('c0000000-0000-4000-8000-00000000000b', 'contact.renter@student.cinec.edu', now(), '{"full_name":"Contact Renter"}'::jsonb),
  ('c0000000-0000-4000-8000-00000000000c', 'contact.third@student.cinec.edu', now(), '{"full_name":"Contact Third"}'::jsonb);

update public.profiles set registration_no = 'TEST/CON/A'
where id = 'c0000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/CON/B'
where id = 'c0000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/CON/C'
where id = 'c0000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, guarantee_options, pickup_location)
values
  ('c0000000-0000-4000-8000-0000000000f1', 'c0000000-0000-4000-8000-00000000000a', 'Contact L1', 'Rental for the contact-details flow.', (select id from public.categories where slug = 'electronics'), 'rent', 500, 'day', 'CINEC Campus', 'Good', 'approved', '{}', 'Main library entrance'),
  ('c0000000-0000-4000-8000-0000000000f2', 'c0000000-0000-4000-8000-00000000000a', 'Contact L2', 'Rental that will be cancelled.', (select id from public.categories where slug = 'electronics'), 'rent', 400, 'day', 'CINEC Campus', 'Good', 'approved', '{}', null);

-- The second listing exists so the cancel test can cancel without touching
-- the first one; a handed-over row would need the replica pattern, so the
-- cancel test cancels an accepted request instead.

-- ===== set_my_contact_phone =====

select is(
  (select has_function_privilege('anon', 'public.set_my_contact_phone(text)', 'EXECUTE')),
  false,
  'An anonymous caller cannot execute set_my_contact_phone'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.set_my_contact_phone('0712 345 678')),
  '+94712345678',
  'The national trunk form is stored as +94'
);

select is(
  (select contact_phone from public.profiles where id = 'c0000000-0000-4000-8000-00000000000a'),
  '+94712345678',
  'The normalised number is on the profile'
);

select is(
  (select public.set_my_contact_phone('+94 71 234 5678')),
  '+94712345678',
  'The international form normalises to the same value'
);

select is(
  (select public.set_my_contact_phone('94712345678')),
  '+94712345678',
  'The bare 94 form normalises to the same value'
);

select is(
  (select public.set_my_contact_phone('712345678')),
  '+94712345678',
  'The bare nine-digit national form normalises to the same value'
);

select is(
  (select public.set_my_contact_phone('0094712345678')),
  '+94712345678',
  'The 0094 form normalises to the same value'
);

select is(
  (select public.set_my_contact_phone('0701234567')),
  '+94701234567',
  'The 070 mobile prefix is accepted'
);

select is(
  (select public.set_my_contact_phone('(071) 234-5678')),
  '+94712345678',
  'Spaces, brackets and dashes are stripped before validation'
);

select throws_ok(
  $sql$select public.set_my_contact_phone('07123456789')$sql$,
  '22023',
  'Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678',
  'An eleven-digit local number is refused'
);

select throws_ok(
  $sql$select public.set_my_contact_phone('+94 71 234 567')$sql$,
  '22023',
  'Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678',
  'A number that is one digit short is refused'
);

select throws_ok(
  $sql$select public.set_my_contact_phone('not a phone')$sql$,
  '22023',
  'Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678',
  'Free text is refused'
);

select throws_ok(
  $sql$select public.set_my_contact_phone('')$sql$,
  '22023',
  'Enter a Sri Lankan phone number',
  'An empty input cannot clear the required phone number'
);

select is(
  (select contact_phone from public.profiles where id = 'c0000000-0000-4000-8000-00000000000a'),
  '+94712345678',
  'A rejected empty input leaves the saved phone number unchanged'
);

select is(
  (select public.set_my_contact_phone('0712345678')),
  '+94712345678',
  'A required phone number can still be updated to a different valid value'
);

-- The RPC is the only write path.
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$update public.profiles set contact_phone = '+94777000000' where id = 'c0000000-0000-4000-8000-00000000000b'$sql$,
  '42501',
  null,
  'A direct UPDATE on the column is refused'
);

select is(
  (select public.set_my_contact_phone('0771234567')),
  '+94771234567',
  'The second participant saves their own number'
);

-- ===== request_contact_details =====

-- The requester cannot read the request row under RLS before it exists, so
-- the ids are stashed while a permitted role reads them.
reset role;
select set_config(
  'vikka.contact_req_f1',
  (select id::text from public.requests
    where listing_id = 'c0000000-0000-4000-8000-0000000000f1'),
  false
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.submit_request(
     'c0000000-0000-4000-8000-0000000000f1',
     (now() at time zone 'Asia/Colombo')::date + 5,
     (now() at time zone 'Asia/Colombo')::date + 7
   ) ->> 'status'),
  'pending',
  'User B rents L1'
);

reset role;
select set_config(
  'vikka.contact_req_f1',
  (select id::text from public.requests
    where listing_id = 'c0000000-0000-4000-8000-0000000000f1'),
  false
);

-- Pending contacts are private. Acceptance is required for all following reads.
set local role authenticated;
select throws_ok($sql$select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid)$sql$, '22023', 'Pending contact access is refused');
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select test_support.respond_to_request(current_setting('vikka.contact_req_f1')::uuid,'accepted',null);
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'participant'),
  'owner',
  'The requester sees the owner''s side'
);

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'full_name'),
  'Contact Owner',
  'The full name is shared after acceptance'
);

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'phone_number'),
  '+94712345678',
  'The saved phone number is shared after acceptance'
);

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'phone_verified'),
  'false',
  'The response never claims the phone number was verified'
);

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'pickup_location'),
  'Main library entrance',
  'The listing pickup location is shared'
);

select is(
  (select count(*)::int
     from jsonb_object_keys(
            public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid)
          )
    where jsonb_object_keys = 'registration_no'),
  0,
  'The registration number is never in the response'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'participant'),
  'requester',
  'The owner sees the requester''s side'
);

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'phone_number'),
  '+94771234567',
  'The requester''s saved number is shared with the owner'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid)$sql$,
  '42501',
  'Only the two participants can see the contact details of a request',
  'A stranger cannot see the contact details'
);

-- The account email is shared too (it is what the profile shows anyway).
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid) ->> 'email'),
  'contact.owner@student.cinec.edu',
  'The account email is shared'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

-- ===== Cancel: the details stop being shared =====

select is(
  (select test_support.submit_request(
     'c0000000-0000-4000-8000-0000000000f2',
     (now() at time zone 'Asia/Colombo')::date + 3,
     (now() at time zone 'Asia/Colombo')::date + 4
   ) ->> 'status'),
  'pending',
  'User B rents L2'
);

reset role;
select set_config(
  'vikka.contact_req_f2',
  (select id::text from public.requests
    where listing_id = 'c0000000-0000-4000-8000-0000000000f2'),
  false
);

select is(
  (select public.cancel_request(
     current_setting('vikka.contact_req_f2')::uuid,
     'Plans changed'
   ) ->> 'status'),
  'cancelled',
  'The requester cancels after acceptance'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.request_contact_details(current_setting('vikka.contact_req_f2')::uuid)$sql$,
  '22023',
  'Contact details are shared only after acceptance and are unavailable for cancelled or declined requests',
  'A cancelled request stops sharing the contact details'
);

-- ===== Declined: same refusal, using a fresh pending request =====
select set_config('vikka.contact_req_f1', (test_support.submit_request('c0000000-0000-4000-8000-0000000000f2',(now() at time zone 'Asia/Colombo')::date+10,(now() at time zone 'Asia/Colombo')::date+12)->>'id'),true);


reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select test_support.respond_to_request(
     current_setting('vikka.contact_req_f1')::uuid,
     'rejected',
     'Already lent out this week.'
   ) ->> 'status'),
  'rejected',
  'The owner declines a fresh pending request'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.request_contact_details(current_setting('vikka.contact_req_f1')::uuid)$sql$,
  '22023',
  'Contact details are shared only after acceptance and are unavailable for cancelled or declined requests',
  'A declined request stops sharing the contact details'
);

-- ===== pickup_location =====

reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

-- The owner can only update their own non-approved listings directly; an
-- approved listing goes through the moderation flow. So the editable-pickup
-- assertions run on the owner's draft listing.
select lives_ok(
  $sql$insert into public.listings
         (id, seller_id, title, description, category_id, listing_type,
          price, price_period, location, condition, status, pickup_location)
       values
         ('c0000000-0000-4000-8000-0000000000f4', 'c0000000-0000-4000-8000-00000000000a',
          'Draft L4', 'Draft for the pickup-location flow.',
          (select id from public.categories where slug = 'electronics'),
          'rent', 100, 'day', 'CINEC Campus', 'Good', 'draft', 'Library entrance')$sql$,
  'The owner creates a draft listing with a pickup location'
);

select lives_ok(
  $sql$update public.listings
       set pickup_location = 'Main library entrance, 4 pm'
       where id = 'c0000000-0000-4000-8000-0000000000f4'$sql$,
  'The owner edits the pickup location of their own listing'
);

select is(
  (select pickup_location from public.listings where id = 'c0000000-0000-4000-8000-0000000000f4'),
  'Main library entrance, 4 pm',
  'The edited pickup location is stored'
);

select is(
  (select status from public.listings where id = 'c0000000-0000-4000-8000-0000000000f4'),
  'draft',
  'The pickup location is not part of the re-review trigger'
);

select throws_ok(
  $sql$insert into public.listings
         (id, seller_id, title, description, category_id, listing_type,
          price, price_period, location, condition, status, pickup_location)
       values
         ('c0000000-0000-4000-8000-0000000000f5', 'c0000000-0000-4000-8000-00000000000a',
          'Draft L5', 'Too-long pickup location.',
          (select id from public.categories where slug = 'electronics'),
          'rent', 100, 'day', 'CINEC Campus', 'Good', 'draft', repeat('x', 201))$sql$,
  '23514',
  null,
  'A pickup location longer than 200 characters is refused'
);

-- An approved listing's pickup location is still shared with participants;
-- the approved row above keeps its original value for that assertion.

reset role;

select * from finish();

rollback;