begin;

-- Campus presentation (04 Dec 2026) - demo accounts (migration 20261204180000),
-- re-read under the public-marketplace model (migration 20261204190000).
--
-- The demo grant is an alternative route to marketplace *writes* for a small,
-- admin-managed allow list. These assertions pin three things:
--
--   1. the student rule itself is untouched (Gmail still not a student email,
--      still not eligible on its own);
--   2. a demo account can write listings and requests, and an account that is
--      not on the list cannot;
--   3. moderation stays with the designated demo admin only - a demo account
--      is never an admin, it cannot grant itself or anyone else demo access,
--      and reading (Home/Browse) stays public.

select plan(31);

-- ===== Fixture (as superuser) =====

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ad000000-0000-4000-8000-000000000001', 'demo.seller@gmail.com', null, '{"full_name":"Demo Seller"}'::jsonb),
  ('ad000000-0000-4000-8000-000000000002', 'demo.buyer@gmail.com', null, '{"full_name":"Demo Buyer"}'::jsonb),
  ('ad000000-0000-4000-8000-000000000003', 'demo.admin@gmail.com', null, '{"full_name":"Demo Admin"}'::jsonb),
  ('ad000000-0000-4000-8000-000000000004', 'outsider@gmail.com', null, '{"full_name":"Not On The List"}'::jsonb),
  ('ad000000-0000-4000-8000-000000000005', 'student.demo@student.cinec.edu', now(), '{"full_name":"Real Student"}'::jsonb);

update public.profiles set registration_no = 'DEMO/2026/001'
where id = 'ad000000-0000-4000-8000-000000000005';

-- ===== Before the grant: the student rule decides, as always =====

select is(public.is_student_email('demo.seller@gmail.com'), false,
  'A Gmail address is still not a student address');

select is(public.is_eligible_student('ad000000-0000-4000-8000-000000000001'), false,
  'A Gmail account is still not an eligible student on its own');

select is(public.has_marketplace_access('ad000000-0000-4000-8000-000000000001'), false,
  'Before the grant a Gmail account has no marketplace access');

-- ===== Only an admin can grant =====

select set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$select public.grant_demo_access('ad000000-0000-4000-8000-000000000004', 'self serve')$$,
  '42501',
  'Only an admin can grant demo access',
  'A non-admin cannot grant demo access'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $$select public.grant_demo_access('ad000000-0000-4000-8000-000000000004', 'guest')$$,
  '42501',
  null,
  'A guest cannot grant demo access'
);

reset role;

-- ===== The grants (as superuser, the way the operator does it) =====
-- The SQL editor has no request context. Clear the claim the guest block left
-- behind so this really is the operator path.
reset role;
select set_config('request.jwt.claims', '', true);

select public.grant_demo_access('ad000000-0000-4000-8000-000000000001', 'presentation seller');
select public.grant_demo_access('ad000000-0000-4000-8000-000000000002', 'presentation buyer');
select public.grant_demo_access('ad000000-0000-4000-8000-000000000003', 'presentation moderator');

-- The designated demo admin is the demo account that also holds the admin role.
update public.user_roles set role = 'admin'
where user_id = 'ad000000-0000-4000-8000-000000000003';

select is((select count(*)::int from public.vikka_demo_accounts), 3,
  'Exactly the three approved demo accounts are on the list');

select is(public.is_demo_account('ad000000-0000-4000-8000-000000000001'), true,
  'A listed account is a demo account');

select is(public.is_demo_account('ad000000-0000-4000-8000-000000000004'), false,
  'An account that was not listed is not a demo account');

select is(public.is_demo_account(null), false,
  'A guest is never a demo account');

select is((select u.email_confirmed_at is not null from auth.users u
           where u.id = 'ad000000-0000-4000-8000-000000000001'), true,
  'Granting demo access confirms the demo account, so sign-in is not blocked');

-- ===== The student rule is unchanged by the grant =====

select is(public.is_student_email('demo.seller@gmail.com'), false,
  'A demo account still does not become a student address');

select is(public.is_eligible_student('ad000000-0000-4000-8000-000000000001'), false,
  'A demo account is not reported as an eligible student');

select is(public.is_eligible_student('ad000000-0000-4000-8000-000000000005'), true,
  'A real student account is unaffected');

-- ===== Writes: demo in, outsider out =====

select is(public.has_marketplace_access('ad000000-0000-4000-8000-000000000001'), true,
  'A demo account may write to the marketplace');

select is(public.has_marketplace_access('ad000000-0000-4000-8000-000000000004'), false,
  'An account off the list still may not write');

select set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$insert into public.listings (id, seller_id, title, category_id, listing_type, price, location, condition, status)
    values ('bd000000-0000-4000-8000-000000000001', 'ad000000-0000-4000-8000-000000000001',
            'Demo camera', (select id from public.categories where slug = 'electronics'),
            'sell', 500, 'Malabe', 'Good', 'pending')$$,
  'The demo seller can create a listing'
);

select is(
  (select seller_id from public.listings where id = 'bd000000-0000-4000-8000-000000000001'),
  'ad000000-0000-4000-8000-000000000001'::uuid,
  'The listing belongs to the demo seller'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$insert into public.listings (seller_id, title, category_id, listing_type, price, location, condition, status)
    values ('ad000000-0000-4000-8000-000000000004', 'Outsider item',
            (select id from public.categories where slug = 'electronics'),
            'sell', 100, 'Malabe', 'Good', 'pending')$$,
  '42501',
  null,
  'An account off the list cannot create a listing'
);

reset role;

-- ===== Moderation: the designated demo admin only =====

select is(public.is_demo_admin('ad000000-0000-4000-8000-000000000003'), true,
  'The demo account holding the admin role is the demo admin');

select is(public.is_demo_admin('ad000000-0000-4000-8000-000000000001'), false,
  'A demo account without the admin role is not a demo admin');

select set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$select public.admin_approve_listing('bd000000-0000-4000-8000-000000000001')$$,
  '42501',
  'Only admins can approve listings',
  'The demo seller cannot approve a listing'
);

select throws_ok(
  $$select public.grant_demo_access('ad000000-0000-4000-8000-000000000004', 'promote a friend')$$,
  '42501',
  null,
  'The demo seller cannot add another demo account'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$select public.admin_approve_listing('bd000000-0000-4000-8000-000000000001')$$,
  'The demo admin approves the demo listing'
);

reset role;

select is(
  (select status from public.listings where id = 'bd000000-0000-4000-8000-000000000001'),
  'approved',
  'The approved listing is public'
);

-- ===== Reading stays public =====

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select isnt_empty(
  $$select 1 from public.listings where id = 'bd000000-0000-4000-8000-000000000001'$$,
  'A guest can still see the approved listing'
);

select throws_ok(
  $$select 1 from public.vikka_demo_accounts$$,
  '42501',
  null,
  'A guest cannot read the demo allow list'
);

reset role;

select set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$select 1 from public.vikka_demo_accounts$$,
  '42501',
  null,
  'A demo account cannot read the allow list either'
);

reset role;

-- ===== Revoking returns the account to the normal rule =====
reset role;
select set_config('request.jwt.claims', '', true);

select public.revoke_demo_access('ad000000-0000-4000-8000-000000000002');

select is(public.is_demo_account('ad000000-0000-4000-8000-000000000002'), false,
  'A revoked account is no longer a demo account');

-- Marketplace access no longer depends on the demo list, because any confirmed
-- address may write. The revoke therefore removes the demo flag and nothing
-- else; the account keeps the access every confirmed account has.
select is(public.is_demo_account('ad000000-0000-4000-8000-000000000002'), false,
  'A revoked account is off the demo allow list');

select is(public.has_marketplace_access('ad000000-0000-4000-8000-000000000002'), true,
  'A revoked account keeps the access every confirmed account has, not more');

select is(public.is_eligible_student('ad000000-0000-4000-8000-000000000005'), true,
  'The student rule is still the student rule');

select * from finish();

rollback;
