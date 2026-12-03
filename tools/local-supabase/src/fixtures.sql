-- Baseline data for the local test database only (never applied to Supabase).
--
-- image_change_status_behavior.test.sql expects at least one row in
-- public.profiles. On staging that is true because real accounts exist; on a
-- fresh local database it is not, so one throw-away account is created here.

insert into auth.users (id, email, raw_user_meta_data)
values (
  '00000000-0000-4000-8000-000000000001',
  'baseline.fixture@local.test',
  '{"full_name":"Baseline Fixture"}'::jsonb
)
on conflict (id) do nothing;
