begin;

-- Admin operations dashboard, account moderation/reports, typed issue review,
-- configurable category/marketplace rules, hidden listings and audit search.
select plan(40);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a9000000-0000-4000-8000-000000000001', 'dashboard.seller@student.cinec.edu', now(), '{"full_name":"Dashboard Seller"}'::jsonb),
  ('a9000000-0000-4000-8000-000000000002', 'dashboard.user@student.cinec.edu', now(), '{"full_name":"Dashboard User"}'::jsonb),
  ('a9000000-0000-4000-8000-000000000003', 'dashboard.admin@local.test', now(), '{"full_name":"Dashboard Admin"}'::jsonb);
update public.user_roles set role = 'admin'
where user_id = 'a9000000-0000-4000-8000-000000000003';

-- Capture staging totals before this transaction adds its own fixtures; staging
-- may already contain unrelated demo listings, reports and transaction issues.
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
create temporary table dashboard_count_baseline as
select public.admin_dashboard_counts() as counts;
grant select on dashboard_count_baseline to public;

-- The settings table is private; only its narrow public-read function is open.
select ok(
  not has_table_privilege('anon', 'public.marketplace_settings', 'SELECT')
  and not has_table_privilege('authenticated', 'public.marketplace_settings', 'SELECT')
  and has_function_privilege('anon', 'public.get_marketplace_settings()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.get_marketplace_settings()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_dashboard_counts()', 'EXECUTE'),
  'Marketplace settings are private behind a public read RPC and admin counts are not public'
);

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is(
  (public.get_marketplace_settings()->'limits'->>'max_listing_photos')::integer,
  3,
  'Guests can read the current public listing limit'
);
select throws_ok(
  $sql$select * from public.marketplace_settings$sql$,
  '42501',
  null,
  'Guests cannot read the settings table directly'
);
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, location, condition, status)
values
  ('b9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', 'Pending textbook', 'Book in good condition for review.', (select id from public.categories where slug = 'textbooks-notes'), 'sell', 500, 'Malabe', 'Good', 'pending'),
  ('b9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000001', 'Published calculator', 'Scientific calculator in good condition.', (select id from public.categories where slug = 'electronics'), 'sell', 2500, 'Malabe', 'Good', 'approved');
update public.listings
set listing_fee_status = 'legacy_exempt', listing_fee_policy_version = 0
where id in ('b9000000-0000-4000-8000-000000000001', 'b9000000-0000-4000-8000-000000000002');
insert into public.listing_reports (id, listing_id, reporter_id, reason, details)
values ('c9000000-0000-4000-8000-000000000001', 'b9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000002', 'other', 'Please review the published listing.');

-- A participant request and two typed statements form one admin evidence bundle.
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
insert into public.requests (id, listing_id, requester_id, owner_id, request_type)
values ('d9000000-0000-4000-8000-000000000001', 'b9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000001', 'sell');
insert into public.request_issues (id, request_id, reporter_id, issue_type, reason, description)
values
  ('e9000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000002', 'condition_or_damage', 'The item condition differs from its description.', 'The battery compartment is damaged.'),
  ('e9000000-0000-4000-8000-000000000002', 'd9000000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', 'communication', 'We need help agreeing on a handover detail.', null);
reset role;

select throws_ok(
  $sql$select public.admin_dashboard_counts()$sql$,
  '42501',
  'Only admins can view the operations dashboard',
  'A regular user cannot read admin dashboard counts'
);

select lives_ok(
  $sql$select public.submit_account_report('a9000000-0000-4000-8000-000000000001', 'scam', 'The seller requested an off-platform payment.')$sql$,
  'A regular user can submit an account report with a selected reason'
);
select is(
  (select status || '|' || reason from public.account_reports
   where reporter_id = 'a9000000-0000-4000-8000-000000000002'),
  'open|scam',
  'The account report is stored as an open report with its reason'
);

select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$select * from public.admin_list_account_reports('open')$sql$,
  '42501',
  'Only admins can see account reports',
  'Regular users cannot open the admin account-report queue'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select target_name || '|' || reporter_name || '|' || status
   from public.admin_list_account_reports('open') limit 1),
  'Dashboard Seller|Dashboard User|open',
  'Admins can review the reporter and reported account'
);
select throws_ok(
  $sql$select public.admin_resolve_account_report((select id from public.account_reports where reporter_id = 'a9000000-0000-4000-8000-000000000002'), 'resolved', null)$sql$,
  '22023',
  'A resolution reason of 3 to 1000 characters is required',
  'An account report cannot be closed without a decision reason'
);
select lives_ok(
  $sql$select public.admin_resolve_account_report((select id from public.account_reports where reporter_id = 'a9000000-0000-4000-8000-000000000002'), 'resolved', 'Reviewed the account evidence and contacted the reporter.')$sql$,
  'An admin can close an account report with a recorded reason'
);
select is(
  (select resolution_note from public.account_reports where reporter_id = 'a9000000-0000-4000-8000-000000000002'),
  'Reviewed the account evidence and contacted the reporter.',
  'The account-report decision reason is retained'
);

select lives_ok(
  $sql$select public.admin_moderate_user('a9000000-0000-4000-8000-000000000001', 'warning', 'Please follow the marketplace safety rules.')$sql$,
  'An admin can issue a reasoned account warning'
);
select lives_ok(
  $sql$select public.admin_moderate_user('a9000000-0000-4000-8000-000000000001', 'suspended', 'Repeated unsafe marketplace conduct.')$sql$,
  'An admin can suspend new marketplace activity with a reason'
);
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (public.my_moderation_status()->>'suspended')::boolean
  and jsonb_array_length(public.my_moderation_status()->'warnings') = 1
  and public.current_user_is_suspended(),
  true,
  'The account can see its warning and suspension notice'
);
select throws_ok(
  $sql$insert into public.listings (seller_id, title, description, category_id, listing_type, price, location, condition, status) values ('a9000000-0000-4000-8000-000000000001', 'Blocked draft', 'This draft cannot be created while suspended.', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'draft')$sql$,
  '42501',
  'Your account is suspended. You cannot create new listings.',
  'A suspended account cannot create a listing'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_moderate_user('a9000000-0000-4000-8000-000000000001', 'restored', 'Suspension reviewed and marketplace access restored.')$sql$,
  'An admin can restore a suspended account with a reason'
);
select is(
  (select count(*)::integer from public.admin_list_user_moderation_actions('a9000000-0000-4000-8000-000000000001')),
  3,
  'Admins can review the complete warning, suspension and restore history'
);
select ok(
  exists (select 1 from public.admin_search_users('dashboard.seller') where user_id = 'a9000000-0000-4000-8000-000000000001' and not suspended),
  'The user search reflects the restored account state'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$insert into public.listings (seller_id, title, description, category_id, listing_type, price, location, condition, status) values ('a9000000-0000-4000-8000-000000000001', 'Restored draft', 'A short description for a new draft.', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'draft')$sql$,
  'After restoration, the user can create a new draft listing'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select ok(
  exists (select 1 from public.admin_list_published_listings() where id = 'b9000000-0000-4000-8000-000000000002'),
  'Admins can see the published-listing moderation queue'
);
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok(
  $sql$select public.admin_hide_listing('b9000000-0000-4000-8000-000000000002', 'Policy violation')$sql$,
  '42501',
  'Only admins can hide published listings',
  'A regular user cannot hide a listing'
);
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select lives_ok(
  $sql$select public.admin_hide_listing('b9000000-0000-4000-8000-000000000002', 'Prohibited item pending review.')$sql$,
  'An admin can hide a published listing with a reason'
);
select is(
  (select hidden_reason from public.admin_list_hidden_listings() where id = 'b9000000-0000-4000-8000-000000000002'),
  'Prohibited item pending review.',
  'The hidden-listing queue retains the moderation reason'
);
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is(
  (select count(*)::integer from public.listings where id = 'b9000000-0000-4000-8000-000000000002'),
  0,
  'A moderation-hidden listing is absent from public reads'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_restore_hidden_listing('b9000000-0000-4000-8000-000000000002', 'Reviewed and safe to republish.')$sql$,
  'An admin can restore the hidden listing with a reason'
);
select ok(
  exists (select 1 from public.admin_list_published_listings() where id = 'b9000000-0000-4000-8000-000000000002')
  and exists (select 1 from public.admin_search_audit_log('listing.hide', 'listing', 100) where entity_id = 'b9000000-0000-4000-8000-000000000002'),
  'The listing is republished and hide/restore actions are searchable in audit history'
);

select lives_ok(
  $sql$select public.admin_save_category(null, 'Dashboard test category', 'dashboard-test-category', false, true, 'Add a category for admin workflow tests.')$sql$,
  'An admin can create a category with an optional-condition rule'
);
select ok(
  exists (select 1 from public.admin_list_categories() where slug = 'dashboard-test-category' and is_active and not requires_condition),
  'The category queue reflects the active category rules'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$do $body$
  declare v_listing_id uuid;
  begin
    insert into public.listings (seller_id, title, description, category_id, listing_type, price, location, condition, status)
    values ('a9000000-0000-4000-8000-000000000002', 'Optional condition item', 'Category policy permits no condition.',
      (select id from public.categories where slug = 'dashboard-test-category'), 'sell', 100, 'Malabe', null, 'draft')
    returning id into v_listing_id;
    perform test_support.submit_listing_for_review(v_listing_id);
  end;
  $body$$sql$,
  'A category with optional condition accepts a pending listing without one'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_save_category((select id from public.categories where slug = 'dashboard-test-category'), 'Dashboard test category', 'dashboard-test-category', false, false, 'Deactivate the temporary workflow test category.')$sql$,
  'An admin can deactivate a category without deleting its history'
);
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok(
  $sql$insert into public.listings (seller_id, title, description, category_id, listing_type, price, location, condition, status) values ('a9000000-0000-4000-8000-000000000002', 'Inactive category item', 'This listing must not be published.', (select id from public.categories where slug = 'dashboard-test-category'), 'sell', 100, 'Malabe', 'Good', 'pending')$sql$,
  'P0001',
  'Selected category is inactive',
  'The database blocks publishing into an inactive category'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_update_marketplace_settings('Use the marketplace safely and meet in a public place.', 'Weapons, illegal drugs, stolen items and counterfeit products.', 4, 9437184, 20, 30, 1000, 3, 'Temporarily tighten listing limits for admin workflow tests.')$sql$,
  'An admin can update marketplace rules and server-enforced limits with a reason'
);
select is(
  (public.get_marketplace_settings()->'limits'->>'max_title_chars')::integer,
  20,
  'The public settings RPC exposes the new title limit without table access'
);
reset role;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$insert into public.listings (seller_id, title, description, category_id, listing_type, price, location, condition, status) values ('a9000000-0000-4000-8000-000000000001', 'This title is far beyond twenty characters', 'Short enough description.', (select id from public.categories where slug = 'electronics'), 'sell', 900, 'Malabe', 'Good', 'draft')$sql$,
  '22023',
  'Listing title must be 20 characters or fewer',
  'Database listing writes enforce the current configurable title limit'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select issue_type from public.admin_list_request_issues_dashboard('open') where id = 'e9000000-0000-4000-8000-000000000001'),
  'condition_or_damage',
  'The admin issue queue exposes the participant-selected issue type'
);
select is(
  (select context->>'issue_type' || '|' || jsonb_array_length(context->'statements')::text
   from (select public.admin_get_request_issue_context('e9000000-0000-4000-8000-000000000001') as context) bundle),
  'condition_or_damage|2',
  'The admin context includes typed issue details and both participant statements'
);
select throws_ok(
  $sql$select public.admin_resolve_request_issue('e9000000-0000-4000-8000-000000000001', 'resolved', 'no')$sql$,
  '22023',
  'A resolution reason of 3 to 2000 characters is required',
  'A transaction issue cannot be closed with a short decision reason'
);
select lives_ok(
  $sql$select public.admin_resolve_request_issue('e9000000-0000-4000-8000-000000000001', 'resolved', 'Reviewed both statements and recorded the agreed next step.')$sql$,
  'An admin can resolve a transaction issue with a reason'
);
select ok(
  exists (select 1 from public.admin_search_audit_log('dispute.resolved', 'dispute', 100) where entity_id = 'e9000000-0000-4000-8000-000000000001'),
  'Typed issue decisions are searchable in the audit log'
);

select is(
  (select
     ((dashboard.counts->>'pending_listings')::integer - (baseline.counts->>'pending_listings')::integer)::text || '|'
     || ((dashboard.counts->>'open_reports')::integer - (baseline.counts->>'open_reports')::integer)::text || '|'
     || ((dashboard.counts->>'open_disputes')::integer - (baseline.counts->>'open_disputes')::integer)::text
   from (select public.admin_dashboard_counts() as counts) dashboard
   cross join dashboard_count_baseline baseline),
  '2|1|1',
  'Dashboard counts include the test fixtures alongside unrelated staging data'
);

reset role;
select * from finish();
rollback;
