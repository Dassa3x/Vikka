begin;

-- Public marketplace access model (migration 20261204190000).
--
-- The acceptance criteria this file pins, in the order they are asked for:
--   1. a brand-new account with an ordinary email address, no campus
--      credentials and no demo grant can create a listing, attach a photo and
--      send a request, once its address is confirmed;
--   2. it cannot approve listings, and it cannot give itself the admin role;
--   3. campus verification grants nothing today and no account is badged;
--   4. an unconfirmed address can do none of it;
--   5. existing data and moderation are untouched.

select plan(30);

-- ===== Fixture: a brand new regular account, and an admin =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('e1000000-0000-4000-8000-000000000001', 'newcomer@example.com', now(), '{"full_name":"Newcomer"}'::jsonb),
  ('e1000000-0000-4000-8000-000000000002', 'unconfirmed.newcomer@example.com', null, '{"full_name":"Unconfirmed"}'::jsonb),
  ('e1000000-0000-4000-8000-000000000003', 'market.admin@example.com', now(), '{"full_name":"Market Admin"}'::jsonb),
  ('e1000000-0000-4000-8000-000000000004', 'campus.student@student.cinec.edu', now(), '{"full_name":"Campus Student"}'::jsonb);

update public.user_roles set role = 'admin'
where user_id = 'e1000000-0000-4000-8000-000000000003';

-- The newcomer owns one approved listing, so there is something to request.
insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000003', 'Admin donated desk lamp',
   (select id from public.categories where slug = 'electronics'), 'sell', 500, null, 'Malabe', 'Good', 'approved');

-- The signup trigger gave every account the default buyer role. Nothing else
-- was granted, and no demo row exists for any of them.
select is(
  (select count(*)::int from public.vikka_demo_accounts d join auth.users u on u.id = d.user_id
    where u.email like '%@example.com'),
  0,
  'The newcomer has no demo grant'
);

select is(
  (select count(*)::int from public.profiles p join auth.users u on u.id = p.id
    where u.email = 'newcomer@example.com' and p.registration_no is not null),
  0,
  'The newcomer has no registration number'
);

select is(
  (select role from public.user_roles where user_id = 'e1000000-0000-4000-8000-000000000001'),
  'buyer',
  'The newcomer got the default buyer role at signup and nothing more'
);

-- ===== Sign in as the newcomer: every normal marketplace action works =====
reset role;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.my_marketplace_eligibility() -> 'eligible',
  'true'::jsonb,
  'A new account with an ordinary address is eligible with nothing enabled for it'
);

select is(
  public.my_marketplace_eligibility() -> 'campus_verified',
  'false'::jsonb,
  'It is not campus verified, and the response says so'
);

select is(
  public.my_marketplace_eligibility() -> 'campus_coming_soon',
  'true'::jsonb,
  'Campus verification is reported as coming soon'
);

select lives_ok(
  $sql$insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, location, condition, status)
       values ('e2000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001',
               'Graphing calculator', 'Barely used, all keys work.',
               (select id from public.categories where slug = 'electronics'), 'sell', 2500, 'Malabe', 'Good', 'draft')$sql$,
  'A new regular user can create a listing'
);

select lives_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('e2000000-0000-4000-8000-000000000002',
               'e1000000-0000-4000-8000-000000000001/e2000000-0000-4000-8000-000000000002/front.jpg', 0)$sql$,
  'The regular user can attach a photo row'
);

select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'e1000000-0000-4000-8000-000000000001/e2000000-0000-4000-8000-000000000002/front.jpg',
               'e1000000-0000-4000-8000-000000000001')$sql$,
  'The regular user can upload the photo object'
);

select lives_ok(
  $sql$update public.listings set status = 'pending' where id = 'e2000000-0000-4000-8000-000000000002'$sql$,
  'The regular user can submit its listing for review'
);

select lives_ok(
  $sql$select public.submit_request('e2000000-0000-4000-8000-000000000001', null, null, 'Interested, is it available?')$sql$,
  'The regular user can send a marketplace request'
);

select is(
  (select count(*)::int from public.requests
    where requester_id = 'e1000000-0000-4000-8000-000000000001'),
  1,
  'The request was stored against the regular user'
);

select throws_ok(
  $sql$select public.set_my_registration_no('CINEC/2026/0001')$sql$,
  '42501',
  'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.',
  'A regular user is told campus verification is coming soon, not asked for a number'
);

-- ===== Moderation is still admin-only =====
select throws_ok(
  $sql$select public.admin_approve_listing('e2000000-0000-4000-8000-000000000002')$sql$,
  '42501',
  'Only admins can approve listings',
  'A regular user cannot approve a listing'
);

select is(
  (select count(*)::int from public.listings
    where id = 'e2000000-0000-4000-8000-000000000002' and status = 'pending'),
  1,
  'The listing is still waiting for an admin'
);

-- ===== The admin role cannot be self-assigned =====
select throws_ok(
  $sql$update public.user_roles set role = 'admin'
       where user_id = 'e1000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  null,
  'A regular user cannot update its own role'
);

select throws_ok(
  $sql$insert into public.user_roles (user_id, role)
       values ('e1000000-0000-4000-8000-000000000001', 'admin')$sql$,
  '42501',
  null,
  'A regular user cannot insert an admin role'
);

select throws_ok(
  $sql$delete from public.user_roles where user_id = 'e1000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  null,
  'A regular user cannot delete its role row'
);

select is(
  (select role from public.user_roles where user_id = 'e1000000-0000-4000-8000-000000000001'),
  'buyer',
  'The role is still buyer'
);

select is(
  public.my_marketplace_eligibility() -> 'admin_exempt',
  'false'::jsonb,
  'The regular user is not treated as an admin'
);

-- ===== The admin can moderate =====
reset role;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.admin_approve_listing('e2000000-0000-4000-8000-000000000002')$sql$,
  'The admin approves the regular user''s listing'
);

select is(
  (select status from public.listings where id = 'e2000000-0000-4000-8000-000000000002'),
  'approved',
  'The approval was stored'
);

-- ===== Unconfirmed account: nothing that writes =====
reset role;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('e1000000-0000-4000-8000-000000000002', 'Not confirmed yet', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  'Confirm your email address before you create a listing',
  'An unconfirmed account cannot create a listing'
);

select throws_ok(
  $sql$select public.submit_request('e2000000-0000-4000-8000-000000000001', null, null, 'nope')$sql$,
  '42501',
  'Confirm your email address before you send requests',
  'An unconfirmed account cannot send a request'
);

-- ===== Guests read, and never write =====
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select is(
  (select count(*)::int from public.listings
    where id in ('e2000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000002')),
  2,
  'A guest sees both approved listings'
);

select throws_ok(
  $sql$insert into public.listings (seller_id, title, listing_type, price, location, status)
       values ('e1000000-0000-4000-8000-000000000001', 'Guest', 'sell', 10, 'Malabe', 'draft')$sql$,
  '42501',
  null,
  'A guest cannot create a listing'
);

-- ===== No verified badge for an unverified account =====
select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['e2000000-0000-4000-8000-000000000002']::uuid[])),
  false,
  'The regular seller is not badged as a campus student'
);

select is(
  (select seller_confirmed_student from public.approved_listing_seller_status(
     array['e2000000-0000-4000-8000-000000000001']::uuid[])),
  false,
  'The admin seller is not badged either'
);

-- ===== Existing data survives =====
reset role;

select is(
  (select count(*)::int from public.listings where seller_id = 'e1000000-0000-4000-8000-000000000001'),
  1,
  'The regular user still owns its listing'
);

select is(
  (select count(*)::int from public.listing_images
    where listing_id = 'e2000000-0000-4000-8000-000000000002'),
  1,
  'The photo row survived the approval'
);

select * from finish();

rollback;
