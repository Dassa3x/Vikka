begin;

-- Day 1 - Irushi: approve / reject permissions, reasons and audit records.

select plan(33);

-- ===== Fixture (as superuser) =====
-- The two sellers are confirmed students with a registration number, so the
-- student-eligibility rule (20261203091000) is not the reason for a refusal.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a4000000-0000-4000-8000-00000000000a', 'mod.seller.a@student.cinec.edu', now(), '{"full_name":"Seller A"}'::jsonb),
  ('a4000000-0000-4000-8000-00000000000b', 'mod.seller.b@student.cinec.edu', now(), '{"full_name":"Seller B"}'::jsonb),
  ('a4000000-0000-4000-8000-00000000000c', 'mod.admin@local.test', now(), '{"full_name":"Admin C"}'::jsonb);

update public.profiles set registration_no = 'TEST/MOD/A'
where id = 'a4000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/MOD/B'
where id = 'a4000000-0000-4000-8000-00000000000b';

update public.user_roles set role = 'admin'
where user_id = 'a4000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
values
  ('b4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a', 'A pending', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 750, 'day', 'CINEC Campus', 'Excellent', 'pending'),
  ('b4000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-00000000000b', 'B pending', (select id from public.categories where slug = 'calculators'), 'sell', 4500, null, 'Malabe', 'Good', 'pending'),
  ('b4000000-0000-4000-8000-000000000003', 'a4000000-0000-4000-8000-00000000000c', 'Admin own pending', (select id from public.categories where slug = 'other'), 'donate', 0, null, 'Malabe', 'Good', 'pending'),
  ('b4000000-0000-4000-8000-000000000004', 'a4000000-0000-4000-8000-00000000000a', 'A draft', (select id from public.categories where slug = 'other'), 'sell', 100, null, 'Malabe', 'Good', 'draft'),
  ('b4000000-0000-4000-8000-000000000005', 'a4000000-0000-4000-8000-00000000000a', 'A second pending', (select id from public.categories where slug = 'other'), 'sell', 200, null, 'Malabe', 'Good', 'pending');

update public.listings
set listing_fee_status = case when listing_type = 'donate' then 'donation' else 'legacy_exempt' end,
    listing_fee_policy_version = case when listing_type = 'donate' then 1 else 0 end
where id in (
  'b4000000-0000-4000-8000-000000000001',
  'b4000000-0000-4000-8000-000000000002',
  'b4000000-0000-4000-8000-000000000003',
  'b4000000-0000-4000-8000-000000000005'
);

insert into public.listing_images (listing_id, storage_path, sort_order)
values
  ('b4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000a/b4000000-0000-4000-8000-000000000001/1.jpg', 0),
  ('b4000000-0000-4000-8000-000000000004', 'a4000000-0000-4000-8000-00000000000a/b4000000-0000-4000-8000-000000000004/1.jpg', 0),
  ('b4000000-0000-4000-8000-000000000005', 'a4000000-0000-4000-8000-00000000000a/b4000000-0000-4000-8000-000000000005/1.jpg', 0);

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.admin_approve_listing(uuid)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.admin_reject_listing(uuid,text)', 'EXECUTE') = false,
  'A guest cannot execute the moderation functions'
);

-- ===== Normal user (Seller B) =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_approve_listing('b4000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'A normal user cannot approve a listing'
);

select throws_ok(
  $sql$select public.admin_reject_listing('b4000000-0000-4000-8000-000000000001', 'No')$sql$,
  '42501',
  'A normal user cannot reject a listing'
);

select throws_ok(
  $sql$update public.listings set status = 'approved' where id = 'b4000000-0000-4000-8000-000000000002'$sql$,
  '42501',
  'A normal user cannot set status=approved on their own listing from the client'
);

select throws_ok(
  $sql$update public.user_roles set role = 'admin' where user_id = 'a4000000-0000-4000-8000-00000000000b'$sql$,
  '42501',
  'A normal user cannot raise their own role'
);

select throws_ok(
  $sql$insert into public.user_roles (user_id, role) values ('a4000000-0000-4000-8000-00000000000b', 'admin')$sql$,
  '42501',
  'A normal user cannot add an admin role row'
);

select is(
  (select count(*)::int from public.listing_moderation_log),
  0,
  'A normal user cannot read the moderation audit log'
);

select throws_ok(
  $sql$insert into public.listing_moderation_log (listing_id, actor_id, previous_status, new_status)
       values ('b4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-00000000000b', 'pending', 'approved')$sql$,
  '42501',
  'A normal user cannot write to the moderation audit log'
);

-- ===== Seller A: cannot reject or write a reason =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$update public.listings set status = 'rejected', rejection_reason = 'self rejection'
       where id = 'b4000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'A seller cannot reject their own listing'
);

select throws_ok(
  $sql$update public.listings set rejection_reason = 'made up reason'
       where id = 'b4000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'A seller cannot write a rejection reason'
);

select is(
  (select count(*)::int from public.listings where status = 'pending' and seller_id = 'a4000000-0000-4000-8000-00000000000a'),
  2,
  'The seller still sees their own pending listings'
);

-- ===== Admin =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listings where status = 'pending'),
  4,
  'The admin sees every pending listing in the queue'
);

select is(
  (select count(*)::int from public.listings where status = 'draft'),
  0,
  'The admin cannot read other users'' drafts'
);

select is(
  (select count(*)::int from public.listing_images),
  2,
  'The admin sees image rows of pending listings only'
);

select throws_ok(
  $sql$select public.admin_approve_listing('b4000000-0000-4000-8000-000000000003')$sql$,
  '42501',
  'An admin cannot approve their own listing'
);

select throws_ok(
  $sql$select public.admin_reject_listing('b4000000-0000-4000-8000-000000000002', '')$sql$,
  '22023',
  'Rejecting without a reason is refused'
);

select throws_ok(
  $sql$select public.admin_reject_listing('b4000000-0000-4000-8000-000000000002', '   ')$sql$,
  '22023',
  'Rejecting with a whitespace-only reason is refused'
);

select lives_ok(
  $sql$select public.admin_approve_listing('b4000000-0000-4000-8000-000000000001')$sql$,
  'The admin approves Seller A''s listing'
);

select is(
  (select status from public.listings where id = 'b4000000-0000-4000-8000-000000000001'),
  'approved',
  'The approved listing has status approved'
);

select is(
  (select previous_status || '>' || new_status || ':' || coalesce(reason, 'none')
     from public.listing_moderation_log
     where listing_id = 'b4000000-0000-4000-8000-000000000001'),
  'pending>approved:none',
  'The approval is audited with old status, new status and no reason'
);

select is(
  (select actor_id = 'a4000000-0000-4000-8000-00000000000c'
          and created_at is not null
     from public.listing_moderation_log
     where listing_id = 'b4000000-0000-4000-8000-000000000001'),
  true,
  'The audit row records the acting admin and a timestamp'
);

select throws_ok(
  $sql$select public.admin_approve_listing('b4000000-0000-4000-8000-000000000001')$sql$,
  'P0001',
  'An approved listing cannot be approved again'
);

select lives_ok(
  $sql$select public.admin_reject_listing('b4000000-0000-4000-8000-000000000002', '  Photos do not show the actual calculator  ')$sql$,
  'The admin rejects Seller B''s listing with a reason'
);

select is(
  (select previous_status || '>' || new_status || ':' || reason
     from public.listing_moderation_log
     where listing_id = 'b4000000-0000-4000-8000-000000000002'),
  'pending>rejected:Photos do not show the actual calculator',
  'The rejection is audited with the reason'
);

select is(
  (select count(*)::int from public.listings where id = 'b4000000-0000-4000-8000-000000000002'),
  0,
  'After the decision the rejected listing leaves the admin queue'
);

-- ===== Atomicity: a failing audit write must not leave the listing approved =====
reset role;

select is(
  (select status || '|' || rejection_reason from public.listings where id = 'b4000000-0000-4000-8000-000000000002'),
  'rejected|Photos do not show the actual calculator',
  'The rejection stores the trimmed reason on the listing'
);

create function public.test_fail_audit_write()
returns trigger
language plpgsql
as $$
begin
  raise exception 'simulated audit failure';
end;
$$;

create trigger test_fail_audit_write_trigger
before insert on public.listing_moderation_log
for each row execute function public.test_fail_audit_write();

select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_approve_listing('b4000000-0000-4000-8000-000000000005')$sql$,
  'P0001',
  'Approval fails when the audit row cannot be written'
);

reset role;

drop trigger test_fail_audit_write_trigger on public.listing_moderation_log;
drop function public.test_fail_audit_write();

select is(
  (select status from public.listings where id = 'b4000000-0000-4000-8000-000000000005'),
  'pending',
  'The listing is still pending: decision and audit are one transaction'
);

-- ===== Seller B sees the rejection reason; nobody else does =====
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select status || '|' || rejection_reason from public.listings where id = 'b4000000-0000-4000-8000-000000000002'),
  'rejected|Photos do not show the actual calculator',
  'The seller sees their own rejected status and the reason'
);

select lives_ok(
  $sql$select test_support.submit_listing_for_review('b4000000-0000-4000-8000-000000000002')$sql$,
  'The seller can resubmit a rejected listing through the review RPC'
);

select is(
  (select status || '|' || coalesce(rejection_reason, 'none') from public.listings where id = 'b4000000-0000-4000-8000-000000000002'),
  'pending|none',
  'Resubmitting clears the old rejection reason'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a4000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listings where id = 'b4000000-0000-4000-8000-000000000002'),
  0,
  'Another seller never sees the rejected listing or its reason'
);

reset role;
select set_config('request.jwt.claims', '{}', true);
set local role anon;

select is(
  (select count(*)::int from public.listings where id = 'b4000000-0000-4000-8000-000000000002'),
  0,
  'A guest never sees the rejected listing or its reason'
);

reset role;

select * from finish();

rollback;
