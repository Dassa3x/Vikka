begin;

-- Day 1 - Malsha: registration number contract (set once, unique, private).

select plan(10);

-- Both students have a confirmed student.cinec.edu address; who may claim a
-- number is covered in day1_student_eligibility.test.sql.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a2000000-0000-4000-8000-000000000001', 'reg.one@student.cinec.edu', now(), '{"full_name":"Reg One"}'::jsonb),
  ('a2000000-0000-4000-8000-000000000002', 'reg.two@student.cinec.edu', now(), '{"full_name":"Reg Two"}'::jsonb);

select ok(
  has_function_privilege('anon', 'public.set_my_registration_no(text)', 'EXECUTE') = false,
  'A guest cannot call the registration number function'
);

select ok(
  has_function_privilege('authenticated', 'public.set_my_registration_no(text)', 'EXECUTE'),
  'A logged-in student can call the function; it checks the caller itself'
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

-- ===== Student one =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  public.set_my_registration_no('  cinec/2021/00123 '),
  'CINEC/2021/00123',
  'The value is trimmed, upper-cased and stored'
);

select throws_ok(
  $sql$select public.set_my_registration_no('CINEC/2021/99999')$sql$,
  '42501',
  'It cannot be changed once set'
);

select throws_ok(
  $sql$select public.set_my_registration_no('ab')$sql$,
  '22023',
  'A value that is too short is rejected'
);

select throws_ok(
  $sql$select public.set_my_registration_no('CINEC 2021 00123')$sql$,
  '22023',
  'Characters outside A-Z, 0-9, / and - are rejected'
);

select throws_ok(
  $sql$update public.profiles set registration_no = 'CINEC/2021/55555' where id = 'a2000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'A direct table update of the column is not permitted'
);

select is(
  (select count(*)::int from public.profiles where id = 'a2000000-0000-4000-8000-000000000002'),
  0,
  'Another student cannot read the registration number'
);

-- ===== Student two: uniqueness =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.set_my_registration_no('CINEC/2021/00123')$sql$,
  '23505',
  'A registration number already used by someone else is rejected'
);

reset role;

select * from finish();

rollback;
