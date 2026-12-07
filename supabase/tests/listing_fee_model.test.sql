begin;

-- Listing-fee policy, owner confirmation, moderation, private payment wait,
-- first-free account reservation/consumption and synthetic verified callbacks.
-- No payment provider is configured: the service-role callbacks below are
-- deterministic database tests and do not create a provider order or move money.
select plan(50);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('f1000000-0000-4000-8000-000000000001', 'fee.seller.a@student.cinec.edu', now(), '{"full_name":"Fee Seller A"}'::jsonb),
  ('f1000000-0000-4000-8000-000000000002', 'fee.seller.b@student.cinec.edu', now(), '{"full_name":"Fee Seller B"}'::jsonb),
  ('f1000000-0000-4000-8000-000000000003', 'fee.admin@local.test', now(), '{"full_name":"Fee Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/FEE/A'
where id = 'f1000000-0000-4000-8000-000000000001';
update public.profiles set registration_no = 'TEST/FEE/B'
where id = 'f1000000-0000-4000-8000-000000000002';
update public.user_roles set role = 'admin'
where user_id = 'f1000000-0000-4000-8000-000000000003';

insert into public.listings (
  id, seller_id, title, description, category_id, listing_type,
  price, price_period, estimated_item_value, location, condition, status
)
values
  ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Fee model first sale', 'A calculator for sale.', (select id from public.categories where slug = 'electronics'), 'sell', 1000, null, null, 'Malabe', 'Good', 'draft'),
  ('f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 'Fee model later rental', 'A camera for daily rent.', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 800, 'day', null, 'Malabe', 'Good', 'draft'),
  ('f2000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001', 'Fee model exchange', 'A hub with an estimated value.', (select id from public.categories where slug = 'electronics'), 'exchange', null, null, 2000, 'Malabe', 'Good', 'draft'),
  ('f2000000-0000-4000-8000-000000000004', 'f1000000-0000-4000-8000-000000000002', 'Fee model donation', 'A notebook to donate.', (select id from public.categories where slug = 'stationery-supplies'), 'donate', 0, null, null, 'Malabe', 'Good', 'draft'),
  ('f2000000-0000-4000-8000-000000000005', 'f1000000-0000-4000-8000-000000000002', 'Fee model second seller sale', 'A book for sale.', (select id from public.categories where slug = 'textbooks-notes'), 'sell', 1000, null, null, 'Malabe', 'Good', 'draft');

-- The same account gets one shared free publication across Sell, Rent and
-- Exchange. Donations remain free without creating or consuming that benefit.
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.get_listing_fee_quote('sell', 1000, null, 'f2000000-0000-4000-8000-000000000001')->>'fee_amount')::numeric,
  0::numeric,
  'The first Sell listing is free'
);
select is(
  public.get_listing_fee_quote('sell', 1000, null, 'f2000000-0000-4000-8000-000000000001')->>'benefit',
  'first_free',
  'The free benefit is explicitly identified before submission'
);
select throws_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000001', 12.50, 1000)$sql$,
  '22023',
  'The listing fee changed',
  'A stale or invented fee cannot be submitted'
);
select throws_ok(
  $sql$update public.listings set status = 'pending' where id = 'f2000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'Confirm the current listing fee before submitting for admin review',
  'A direct status update cannot bypass fee confirmation'
);
select lives_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000001', 0, 1000)$sql$,
  'The owner confirms the quoted free amount and submits for review'
);
reset role;
select is(
  (select status || '|' || listing_fee_status || '|' || listing_fee_amount::text || '|' || listing_fee_basis::text || '|' || price::text
   from public.listings where id = 'f2000000-0000-4000-8000-000000000001'),
  'pending|free_reserved|0.00|1000.00|1000.00',
  'Submission reserves the free benefit without changing the buyer-facing asking price'
);
select is(
  (select reserved_listing_id::text from public.listing_fee_accounts where seller_id = 'f1000000-0000-4000-8000-000000000001'),
  'f2000000-0000-4000-8000-000000000001',
  'Only one listing can reserve the account benefit at a time'
);

select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.get_listing_fee_quote('rent', 800, null, 'f2000000-0000-4000-8000-000000000002')->>'fee_amount')::numeric,
  40::numeric,
  'The next Rent listing is charged five percent of its unchanged daily rate'
);
select is(
  public.get_listing_fee_quote('rent', 800, null, 'f2000000-0000-4000-8000-000000000002')->>'benefit',
  'fee_due',
  'The Rent listing cannot claim the first-free benefit reserved by the Sell listing'
);
select lives_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000002', 40, 800)$sql$,
  'The owner confirms the five-percent Rent fee and submits for review'
);
reset role;
select is(
  (select status || '|' || listing_fee_status from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  'pending|fee_due',
  'A fee-bearing listing waits for moderation before any payment is due'
);

-- Approval consumes the free benefit only when the first listing publishes.
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_approve_listing('f2000000-0000-4000-8000-000000000001')$sql$,
  'An admin approves the first-free Sell listing'
);
reset role;
select is(
  (select status || '|' || listing_fee_status from public.listings where id = 'f2000000-0000-4000-8000-000000000001'),
  'approved|free_published',
  'The first listing is public and the free benefit is recorded separately'
);
select is(
  (select consumed_listing_id::text from public.listing_fee_accounts where seller_id = 'f1000000-0000-4000-8000-000000000001'),
  'f2000000-0000-4000-8000-000000000001',
  'Publication permanently consumes the account-level first-free benefit'
);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_approve_listing('f2000000-0000-4000-8000-000000000002')$sql$,
  'An admin approves the later Rent listing'
);
reset role;
select is(
  (select status || '|' || listing_fee_status || '|' || listing_fee_amount::text || '|' || price::text
   from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  'awaiting_payment|fee_due|40.00|800.00',
  'Admin approval creates a private payment-pending state without changing the buyer rate'
);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is(
  (select count(*)::integer from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  0,
  'Buyers cannot see an approved-but-unpaid listing'
);

-- Checkout order creation is owner-scoped and idempotent. No provider is
-- contacted by this internal operation.
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select set_config(
  'test.fee_payment_id',
  public.create_listing_fee_payment('f2000000-0000-4000-8000-000000000002')->>'payment_id',
  true
);
select is(
  public.create_listing_fee_payment('f2000000-0000-4000-8000-000000000002')->>'payment_id',
  current_setting('test.fee_payment_id'),
  'Retrying payment-order creation returns the same pending order'
);
select throws_ok(
  $sql$select public.record_listing_fee_payment_event(current_setting('test.fee_payment_id')::uuid, 'test-provider', 'evt-not-authorized', 'pay-not-authorized', 'succeeded', 40, 'LKR')$sql$,
  '42501',
  'permission denied for function record_listing_fee_payment_event',
  'A seller cannot self-report payment success'
);
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select is(
  public.record_listing_fee_payment_event(current_setting('test.fee_payment_id')::uuid, 'test-provider', 'evt-rent-paid', 'pay-rent-paid', 'succeeded', 40, 'LKR')->>'result',
  'paid',
  'A service-role verified payment event completes the separate fee payment'
);
select is(
  public.record_listing_fee_payment_event(current_setting('test.fee_payment_id')::uuid, 'test-provider', 'evt-rent-paid', 'pay-rent-paid', 'succeeded', 40, 'LKR')->>'result',
  'duplicate',
  'A repeated provider event is idempotent'
);
reset role;
select is(
  (select status || '|' || listing_fee_status || '|' || price::text || '|' || listing_fee_amount::text
   from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  'approved|paid|800.00|40.00',
  'Payment publishes the listing while the buyer-facing daily rate remains unchanged'
);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is(
  (select count(*)::integer from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  1,
  'The paid listing becomes visible to buyers'
);

-- A donation is always free but does not create or consume a seller benefit.
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.get_listing_fee_quote('donate', 0, null, 'f2000000-0000-4000-8000-000000000004')->>'fee_amount')::numeric,
  0::numeric,
  'A donation always has a zero listing fee'
);
select is(
  public.get_listing_fee_quote('donate', 0, null, 'f2000000-0000-4000-8000-000000000004')->>'benefit',
  'donation',
  'A donation is not described as the first-free benefit'
);
select lives_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000004', 0, null)$sql$,
  'The owner submits a donation without a fee'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_approve_listing('f2000000-0000-4000-8000-000000000004')$sql$,
  'An admin approves the donation without requiring payment'
);
reset role;
select is(
  (select count(*)::integer from public.listing_fee_accounts where seller_id = 'f1000000-0000-4000-8000-000000000002'),
  0,
  'A donation creates no first-free account reservation or consumption'
);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is(
  public.get_listing_fee_quote('sell', 1000, null, 'f2000000-0000-4000-8000-000000000005')->>'benefit',
  'first_free',
  'The same seller still has a first-free benefit after donating'
);
select lives_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000005', 0, 1000)$sql$,
  'The seller reserves the benefit for a Sell listing after donating'
);
select lives_ok(
  $sql$select public.withdraw_listing_for_review('f2000000-0000-4000-8000-000000000005')$sql$,
  'The seller can withdraw a pending listing'
);
reset role;
select is(
  (select coalesce(reserved_listing_id::text, 'none') || '|' || listing_fee_status
   from public.listing_fee_accounts a join public.listings l on l.id = 'f2000000-0000-4000-8000-000000000005'
   where a.seller_id = 'f1000000-0000-4000-8000-000000000002'),
  'none|unsubmitted',
  'Withdrawing a first-free submission releases the reservation for a later attempt'
);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.get_listing_fee_quote('sell', 1000, null, 'f2000000-0000-4000-8000-000000000005')->>'benefit'),
  'first_free',
  'A withdrawn unpublished listing does not consume the benefit'
);

-- Exchange fees use estimated item value, not a cash amount, and share the
-- same already-consumed account benefit as Rent and Sell.
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.get_listing_fee_quote('exchange', null, 2000, 'f2000000-0000-4000-8000-000000000003')->>'fee_amount')::numeric,
  100::numeric,
  'A later Exchange listing is charged five percent of estimated item value'
);
select is(
  (public.get_listing_fee_quote('exchange', null, 2000, 'f2000000-0000-4000-8000-000000000003')->>'fee_basis')::numeric,
  2000::numeric,
  'The fee basis for Exchange is the owner-estimated value'
);
select throws_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000003', 100, 1000)$sql$,
  '22023',
  'The listing fee changed',
  'Exchange submission rejects a stale estimated-value basis'
);
select lives_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000003', 100, 2000)$sql$,
  'The owner confirms the Exchange value and separate fee'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_approve_listing('f2000000-0000-4000-8000-000000000003')$sql$,
  'An admin approves the fee-bearing Exchange listing'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select set_config(
  'test.exchange_payment_id',
  public.create_listing_fee_payment('f2000000-0000-4000-8000-000000000003')->>'payment_id',
  true
);
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select is(
  public.record_listing_fee_payment_event(current_setting('test.exchange_payment_id')::uuid, 'test-provider', 'evt-exchange-mismatch', 'pay-exchange-mismatch', 'succeeded', 99, 'LKR')->>'result',
  'mismatch',
  'A provider amount mismatch is recorded for reconciliation, not publication'
);
reset role;
select is(
  (select status || '|' || listing_fee_status from public.listings where id = 'f2000000-0000-4000-8000-000000000003'),
  'awaiting_payment|fee_due',
  'An unmatched Exchange payment leaves the listing private'
);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is(
  (select count(*)::integer from public.listings where id = 'f2000000-0000-4000-8000-000000000003'),
  0,
  'An Exchange listing stays hidden until a matching event is verified'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select set_config(
  'test.exchange_payment_id',
  public.create_listing_fee_payment('f2000000-0000-4000-8000-000000000003')->>'payment_id',
  true
);
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select is(
  public.record_listing_fee_payment_event(current_setting('test.exchange_payment_id')::uuid, 'test-provider', 'evt-exchange-paid', 'pay-exchange-paid', 'succeeded', 100, 'LKR')->>'result',
  'paid',
  'A matching synthetic Exchange payment publishes the listing'
);
reset role;
select is(
  (select status || '|' || listing_fee_status || '|' || listing_fee_amount::text || '|' || estimated_item_value::text || '|' || coalesce(price::text, 'none')
   from public.listings where id = 'f2000000-0000-4000-8000-000000000003'),
  'approved|paid|100.00|2000.00|none',
  'Exchange publication keeps the estimated value separate from a buyer cash price'
);

-- A fee-basis edit to an existing publication goes back to draft for fresh
-- confirmation, then requires another approved-and-paid publication cycle.
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$update public.listings set price = 1200 where id = 'f2000000-0000-4000-8000-000000000002'$sql$,
  'The owner may change the asking rate on a published Rent listing'
);
reset role;
select is(
  (select status || '|' || listing_fee_status from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  'draft|unsubmitted',
  'Changing the fee basis invalidates the old confirmation and returns the listing to draft'
);
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.get_listing_fee_quote('rent', 1200, null, 'f2000000-0000-4000-8000-000000000002')->>'fee_amount')::numeric,
  60::numeric,
  'The revised fee is recalculated from the updated buyer-facing rate'
);
select throws_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000002', 40, 800)$sql$,
  '22023',
  'The listing fee changed',
  'An old fee quote cannot confirm a changed listing basis'
);
select lives_ok(
  $sql$select public.submit_listing_for_review('f2000000-0000-4000-8000-000000000002', 60, 1200)$sql$,
  'The owner submits the edited listing after confirming the revised fee'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_approve_listing('f2000000-0000-4000-8000-000000000002')$sql$,
  'A second admin approval sends the edited listing back to payment-pending'
);
reset role;
select is(
  (select status || '|' || listing_fee_status || '|' || listing_fee_amount::text || '|' || price::text
   from public.listings where id = 'f2000000-0000-4000-8000-000000000002'),
  'awaiting_payment|fee_due|60.00|1200.00',
  'The revised listing is not public until its newly confirmed fee is paid'
);

select * from finish();
rollback;
