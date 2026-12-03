-- Baseline data for the local test database only (never applied to Supabase).
--
-- image_change_status_behavior.test.sql expects at least one row in
-- public.profiles. On staging that is true because real accounts exist; on a
-- fresh local database it is not, so one throw-away account is created here.

-- A confirmed student account with a saved registration number, like the
-- accounts the app creates.
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
values (
  '00000000-0000-4000-8000-000000000001',
  'baseline.fixture@student.cinec.edu',
  '{"full_name":"Baseline Fixture"}'::jsonb,
  now()
)
on conflict (id) do nothing;

update public.profiles
set registration_no = 'TEST/BASELINE/001'
where id = '00000000-0000-4000-8000-000000000001'
  and registration_no is null;
