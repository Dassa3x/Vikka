begin;

-- Registration number contract, under the public-marketplace model
-- (migration 20261204190000).
--
-- The column, the unique constraint and the write-once rule all still exist,
-- because the campus rollout will reuse them. What changed is that the
-- marketplace never asks for a number: the function is closed with a
-- "coming soon" refusal, so no account can save one and no account can be
-- blocked for not having one.
--
-- The previous assertions here covered trimming, upper-casing, the format
-- rules and uniqueness through the function. Those rules still live in the
-- function body, but they cannot be reached while it is closed, so the
-- reachable surface is what is asserted: who may call it, that a guest is
-- refused, and that a signed-in account is told campus verification is
-- coming soon rather than being asked for a number.

select plan(9);

-- A campus address and an ordinary address, both confirmed.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a2000000-0000-4000-8000-000000000001', 'reg.one@student.cinec.edu', now(), '{"full_name":"Reg One"}'::jsonb),
  ('a2000000-0000-4000-8000-000000000002', 'reg.two@outlook.com', now(), '{"full_name":"Reg Two"}'::jsonb);

select ok(
  has_function_privilege('anon', 'public.set_my_registration_no(text)', 'EXECUTE') = false,
  'A guest cannot call the registration number function'
);

select ok(
  has_function_privilege('authenticated', 'public.set_my_registration_no(text)', 'EXECUTE'),
  'A logged-in account can call the function; it decides inside'
);

-- ===== Logged out =====
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select throws_ok(
  $sql$select public.set_my_registration_no('CINEC/2021/00123')$sql$,
  '42501',
  'A guest call is rejected'
);

-- ===== Campus address: coming soon =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.set_my_registration_no('  cinec/2021/00123 ')$sql$,
  '42501',
  'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.',
  'A campus address is told campus verification is coming soon'
);

select is(
  (select registration_no from public.profiles where id = 'a2000000-0000-4000-8000-000000000001'),
  null,
  'Nothing was stored'
);

-- ===== Ordinary address: the same answer, and no extra requirement =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.set_my_registration_no('CINEC/2021/00123')$sql$,
  '42501',
  'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.',
  'An ordinary address gets the same coming-soon answer'
);

select is(
  public.my_marketplace_eligibility() ->> 'eligible',
  'true',
  'An ordinary address needs no registration number to use the marketplace'
);

select is(
  public.my_marketplace_eligibility() ->> 'campus_verified',
  'false',
  'The ordinary address is reported as not campus verified'
);

select is(
  (select count(*)::int from public.profiles where registration_no is not null),
  0,
  'No registration number was stored for either account'
);

reset role;

select * from finish();

rollback;
