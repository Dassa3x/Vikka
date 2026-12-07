begin;

select plan(11);

create temporary table user_directory_baseline as
select count(*)::bigint as total_users from auth.users;
grant select on user_directory_baseline to public;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data, created_at)
values
  ('f9000000-0000-4000-8000-000000000001', 'directory.old@example.test', now(), '{"full_name":"Directory Old"}'::jsonb, now() + interval '98 years'),
  ('f9000000-0000-4000-8000-000000000002', 'directory.unconfirmed@example.test', null, '{"full_name":"Directory Unconfirmed"}'::jsonb, now() + interval '99 years'),
  ('f9000000-0000-4000-8000-000000000003', 'directory.admin@example.test', now(), '{"full_name":"Directory Admin"}'::jsonb, now() + interval '100 years');
update public.user_roles set role = 'admin'
where user_id = 'f9000000-0000-4000-8000-000000000003';

select ok(
  has_function_privilege('authenticated', 'public.admin_list_users(integer,integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_list_users(integer,integer)', 'EXECUTE'),
  'Only authenticated sessions can call the admin user-directory RPC'
);

select set_config('request.jwt.claims', '{"sub":"f9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

select is(
  (public.admin_list_users(2, 0)->>'total_users')::bigint,
  (select total_users + 3 from user_directory_baseline),
  'The response includes the total number of registered accounts, including unconfirmed accounts'
);
select is(
  jsonb_array_length(public.admin_list_users(2, 0)->'users'),
  2,
  'The directory returns only the requested page size'
);
select is(
  public.admin_list_users(1, 0)->'users'->0->>'user_id',
  'f9000000-0000-4000-8000-000000000003',
  'The first page is ordered by newest account creation first'
);
select is(
  public.admin_list_users(1, 1)->'users'->0->>'user_id',
  'f9000000-0000-4000-8000-000000000002',
  'A later offset returns the next account in order'
);
select is(
  public.admin_list_users(1, 2)->'users'->0->>'user_id',
  'f9000000-0000-4000-8000-000000000001',
  'Pagination reaches the older registered account'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.admin_list_users(3, 0)->'users') as listed(user_row)
    where user_row->>'user_id' = 'f9000000-0000-4000-8000-000000000002'
      and user_row->>'full_name' = 'Directory Unconfirmed'
      and user_row->>'email' = 'directory.unconfirmed@example.test'
      and user_row->>'email_confirmed' = 'false'
  ),
  'Unconfirmed accounts still appear with basic account details'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.admin_list_users(3, 0)->'users') as listed(user_row)
    where user_row->>'user_id' = 'f9000000-0000-4000-8000-000000000002'
      and not (user_row ? 'contact_phone')
      and not (user_row ? 'cinec_id_number')
  ),
  'The directory does not expose private profile fields'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"f9000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$select public.admin_list_users()$sql$,
  '42501',
  'Only admins can list accounts',
  'Regular authenticated users cannot list other accounts'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"f9000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$select public.admin_list_users(0, 0)$sql$,
  '22023',
  'Choose a page size from 1 to 50 and a non-negative offset',
  'The function rejects an invalid page size'
);
select throws_ok(
  $sql$select public.admin_list_users(25, -1)$sql$,
  '22023',
  'Choose a page size from 1 to 50 and a non-negative offset',
  'The function rejects a negative page offset'
);

reset role;
select * from finish();
rollback;
