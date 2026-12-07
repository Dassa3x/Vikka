begin;
select plan(17);

insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values
  ('b6500000-0000-4000-8000-000000000001','listing-notify-admin-a@local.test',now(),'{}'),
  ('b6500000-0000-4000-8000-000000000002','listing-notify-admin-b@local.test',now(),'{}'),
  ('b6500000-0000-4000-8000-000000000003','listing-notify-owner@student.cinec.edu',now(),'{}'),
  ('b6500000-0000-4000-8000-000000000004','listing-notify-other@student.cinec.edu',now(),'{}');

update public.user_roles set role='admin'
where user_id in ('b6500000-0000-4000-8000-000000000001','b6500000-0000-4000-8000-000000000002');
update public.profiles set registration_no='TEST/NOTIFY/OWNER'
where id='b6500000-0000-4000-8000-000000000003';
update public.profiles set registration_no='TEST/NOTIFY/OTHER'
where id='b6500000-0000-4000-8000-000000000004';

insert into public.listings (id,seller_id,title,description,category_id,listing_type,price,price_period,location,condition,status)
values
  ('c6500000-0000-4000-8000-000000000001','b6500000-0000-4000-8000-000000000003','Notify laptop bag','A used laptop bag in good condition.',(select id from public.categories limit 1),'sell',1000,null,'Malabe','Good','draft'),
  ('c6500000-0000-4000-8000-000000000002','b6500000-0000-4000-8000-000000000003','Notify published calculator','A calculator in good condition.',(select id from public.categories limit 1),'sell',2000,null,'Malabe','Good','approved');
update public.listings
set listing_fee_status='legacy_exempt', listing_fee_policy_version=0
where id='c6500000-0000-4000-8000-000000000002';

-- Saving a draft does not create an admin alert.
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  0,
  'A saved draft does not notify admins'
);
reset role;

-- An owner submission notifies all admins exactly once.
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select lives_ok(
  $$select test_support.submit_listing_for_review('c6500000-0000-4000-8000-000000000001')$$,
  'The owner confirms the fee and submits a draft for review'
);
reset role;

select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  1,
  'The first admin receives one submission notification'
);
select is(
  (select kind||'|'||title||'|'||body||'|'||listing_id::text
   from public.list_my_notifications(false) where kind='listing_submitted'),
  'listing_submitted|New listing awaiting review|Notify laptop bag is waiting for admin review.|c6500000-0000-4000-8000-000000000001',
  'The notification includes the listing title and id'
);
reset role;

select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  1,
  'The second admin also receives the notification'
);
reset role;

select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  0,
  'The seller does not receive the admin-only submission notification'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000004","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  0,
  'A non-admin user does not receive the notification'
);
reset role;

-- A no-op pending update does not duplicate the alert.
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select lives_ok(
  $$select test_support.submit_listing_for_review('c6500000-0000-4000-8000-000000000001')$$,
  'The owner can retry a pending submission without changing its state'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  1,
  'A pending-to-pending update does not duplicate the notification'
);
reset role;

-- A rejected listing resubmitted by its owner creates a fresh admin alert.
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select lives_ok(
  $$select public.admin_reject_listing('c6500000-0000-4000-8000-000000000001','Add more detail')$$,
  'The moderation decision rejects the listing'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select lives_ok(
  $$select test_support.submit_listing_for_review('c6500000-0000-4000-8000-000000000001')$$,
  'The owner confirms the fee again and resubmits the corrected listing'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  2,
  'The first admin is notified again when the listing is resubmitted'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  2,
  'The second admin is notified again when the listing is resubmitted'
);
reset role;

-- Editing an approved listing can send it back to review in a BEFORE trigger;
-- the AFTER notification trigger must still see and alert on that transition.
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select lives_ok(
  $$update public.listings set title='Notify calculator updated' where id='c6500000-0000-4000-8000-000000000002'$$,
  'The owner edits a published listing'
);
select is(
  (select status from public.listings where id='c6500000-0000-4000-8000-000000000002'),
  'pending',
  'The edited published listing returns to review'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  3,
  'The first admin is notified when an approved listing returns to review'
);
reset role;
select set_config('request.jwt.claims','{"sub":"b6500000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
select is(
  (select count(*)::int from public.list_my_notifications(false) where kind='listing_submitted'),
  3,
  'The second admin is notified when an approved listing returns to review'
);

reset role;
select * from finish();
rollback;
