begin;

-- Day 1 - Malsha: the full name typed at signup reaches public.profiles.

select plan(8);

-- ===== Fixture =====
insert into auth.users (id, email, raw_user_meta_data)
values
  ('a1000000-0000-4000-8000-000000000001', 'named@student.cinec.edu', '{"full_name":"Nimali Perera"}'::jsonb),
  ('a1000000-0000-4000-8000-000000000002', 'noname@student.cinec.edu', '{}'::jsonb),
  ('a1000000-0000-4000-8000-000000000003', 'blank@student.cinec.edu', '{"full_name":"   "}'::jsonb),
  ('a1000000-0000-4000-8000-000000000004', 'long@student.cinec.edu', jsonb_build_object('full_name', repeat('x', 150))),
  ('a1000000-0000-4000-8000-000000000005', 'other@student.cinec.edu', '{"full_name":"Other Student"}'::jsonb);

select is(
  (select full_name from public.profiles where id = 'a1000000-0000-4000-8000-000000000001'),
  'Nimali Perera',
  'Signup full name is copied into profiles'
);

select is(
  (select full_name from public.profiles where id = 'a1000000-0000-4000-8000-000000000002'),
  null::text,
  'A signup without a name leaves full_name empty'
);

select is(
  (select full_name from public.profiles where id = 'a1000000-0000-4000-8000-000000000003'),
  null::text,
  'A whitespace-only name is stored as empty'
);

select is(
  (select char_length(full_name)::int from public.profiles where id = 'a1000000-0000-4000-8000-000000000004'),
  100,
  'An over-long name is cut to 100 characters'
);

select is(
  (select role from public.user_roles where user_id = 'a1000000-0000-4000-8000-000000000001'),
  'buyer',
  'Every new account starts with the buyer role'
);

-- ===== Profile visibility =====
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.profiles where id = 'a1000000-0000-4000-8000-000000000001'),
  1,
  'A student can read their own profile'
);

select is(
  (select count(*)::int from public.profiles where id = 'a1000000-0000-4000-8000-000000000005'),
  0,
  'A student cannot read another profile'
);

reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select throws_ok(
  $sql$select count(*) from public.profiles$sql$,
  '42501',
  'A guest has no access to the profiles table'
);

reset role;

select * from finish();

rollback;
