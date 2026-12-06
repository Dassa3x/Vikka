begin;

select plan(8);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a6100000-0000-4000-8000-000000000001', 'pending.profile@example.test', now(), '{"full_name":"Metadata Name"}'::jsonb),
  ('a6100000-0000-4000-8000-000000000002', 'pending.fullname@example.test', now(), '{"full_name":"Metadata Full Name"}'::jsonb),
  ('a6100000-0000-4000-8000-000000000003', 'pending.name@example.test', now(), '{"name":"Legacy Metadata Name"}'::jsonb),
  ('a6100000-0000-4000-8000-000000000004', 'pending.unknown@example.test', now(), '{}'::jsonb),
  ('a6100000-0000-4000-8000-000000000005', 'pending.admin@example.test', now(), '{"full_name":"Queue Admin"}'::jsonb);

update public.profiles set full_name = 'Profile Display Name', registration_no = 'TEST/PENDING/01'
where id = 'a6100000-0000-4000-8000-000000000001';
update public.profiles set full_name = null, registration_no = 'TEST/PENDING/02'
where id = 'a6100000-0000-4000-8000-000000000002';
update public.profiles set full_name = null, registration_no = 'TEST/PENDING/03'
where id = 'a6100000-0000-4000-8000-000000000003';
update public.profiles set full_name = null, registration_no = 'TEST/PENDING/04'
where id = 'a6100000-0000-4000-8000-000000000004';
update public.user_roles set role = 'admin'
where user_id = 'a6100000-0000-4000-8000-000000000005';

insert into public.listings (
  id, seller_id, title, category_id, listing_type, price, location, condition, status
) values
  ('b6100000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000001', 'Profile-name pending listing', (select id from public.categories where slug = 'other'), 'sell', 2500, 'CINEC Campus', 'Good', 'pending'),
  ('b6100000-0000-4000-8000-000000000002', 'a6100000-0000-4000-8000-000000000002', 'Full-name metadata pending listing', (select id from public.categories where slug = 'other'), 'sell', 2500, 'CINEC Campus', 'Good', 'pending'),
  ('b6100000-0000-4000-8000-000000000003', 'a6100000-0000-4000-8000-000000000003', 'Name metadata pending listing', (select id from public.categories where slug = 'other'), 'sell', 2500, 'CINEC Campus', 'Good', 'pending'),
  ('b6100000-0000-4000-8000-000000000004', 'a6100000-0000-4000-8000-000000000004', 'Unknown seller pending listing', (select id from public.categories where slug = 'other'), 'sell', 2500, 'CINEC Campus', 'Good', 'pending'),
  ('b6100000-0000-4000-8000-000000000005', 'a6100000-0000-4000-8000-000000000001', 'Draft not in the admin queue', (select id from public.categories where slug = 'other'), 'sell', 2500, 'CINEC Campus', 'Good', 'draft');

select ok(
  to_regprocedure('public.admin_list_pending_listings()') is not null
  and has_function_privilege('authenticated', 'public.admin_list_pending_listings()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_list_pending_listings()', 'EXECUTE'),
  'Only authenticated callers can reach the admin-checked pending-listings RPC'
);

select set_config('request.jwt.claims', '{"sub":"a6100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$select * from public.admin_list_pending_listings()$sql$,
  '42501',
  'Only admins can review pending listings',
  'A regular user cannot read seller names from the pending queue RPC'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a6100000-0000-4000-8000-000000000005","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select seller_name from public.admin_list_pending_listings() where id = 'b6100000-0000-4000-8000-000000000001'),
  'Profile Display Name',
  'The profile display name is preferred'
);
select is(
  (select seller_name from public.admin_list_pending_listings() where id = 'b6100000-0000-4000-8000-000000000002'),
  'Metadata Full Name',
  'The full_name auth metadata is used when the profile name is blank'
);
select is(
  (select seller_name from public.admin_list_pending_listings() where id = 'b6100000-0000-4000-8000-000000000003'),
  'Legacy Metadata Name',
  'The legacy name metadata is used when no profile/full_name is available'
);
select is(
  (select seller_name from public.admin_list_pending_listings() where id = 'b6100000-0000-4000-8000-000000000004'),
  'Unknown seller',
  'A missing display name gets a human-readable fallback rather than a UUID'
);
select is(
  (select count(*)::integer from public.admin_list_pending_listings()),
  4,
  'The RPC returns pending submissions only, excluding drafts'
);
select ok(
  not exists (
    select 1
    from unnest((select proargnames from pg_proc where oid = 'public.admin_list_pending_listings()'::regprocedure)) as result_column(name)
    where result_column.name in ('email', 'contact_phone', 'phone_number')
  ),
  'The RPC response does not include email or contact details'
);

select * from finish();
rollback;
