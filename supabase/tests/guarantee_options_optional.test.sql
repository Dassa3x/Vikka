begin;
select plan(11);

insert into auth.users(id,email,email_confirmed_at) values
  ('cd555555-0000-4000-8000-000000000001','guarantee-owner@example.com',now()),
  ('cd555555-0000-4000-8000-000000000002','guarantee-renter@example.com',now());

insert into public.listings(id,seller_id,title,category_id,listing_type,price,price_period,location,condition,status,guarantee_options,guarantee_options_explicit)
values
  ('ce555555-0000-4000-8000-000000000001','cd555555-0000-4000-8000-000000000001','No guarantee fixture',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','approved',array[]::text[],true),
  ('ce555555-0000-4000-8000-000000000002','cd555555-0000-4000-8000-000000000001','Removed guarantee fixture',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','approved',array[]::text[],true),
  ('ce555555-0000-4000-8000-000000000003','cd555555-0000-4000-8000-000000000001','Legacy guarantee fixture',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','approved',array[]::text[],false),
  ('ce555555-0000-4000-8000-000000000004','cd555555-0000-4000-8000-000000000001','Approval transition fixture',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','approved',array[]::text[],false);

select set_config('test.start',((now() at time zone 'Asia/Colombo')::date+2)::text,true);
select set_config('test.end',((now() at time zone 'Asia/Colombo')::date+4)::text,true);
select set_config('request.jwt.claims','{"sub":"cd555555-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;

select lives_ok(
  $$select test_support.submit_request('ce555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,'No guarantee required')$$,
  'A new rental with no offered guarantees accepts a request without a selection'
);
select is(
  (select selected_guarantee::text from public.requests where listing_id='ce555555-0000-4000-8000-000000000001' and requester_id='cd555555-0000-4000-8000-000000000002'),
  null::text,
  'No guarantee is recorded when the owner offers none'
);
select throws_ok(
  $$select public.submit_request('ce555555-0000-4000-8000-000000000002',current_setting('test.start')::date,current_setting('test.end')::date,null,'Temporary custody of NIC until item return (where permitted)',true,'rental-v2',jsonb_build_object('item','Removed guarantee fixture','pickup_date',current_setting('test.start')::date,'return_date',current_setting('test.end')::date,'guarantee','Temporary custody of NIC until item return (where permitted)','daily_price',100,'total',200))$$,
  '22023',
  'A removed default cannot be selected by a stale client'
);
select lives_ok(
  $$select test_support.submit_request('ce555555-0000-4000-8000-000000000003',current_setting('test.start')::date,current_setting('test.end')::date,'Legacy request')$$,
  'A legacy listing retains its historical implicit defaults'
);
select is(
  (select selected_guarantee from public.requests where listing_id='ce555555-0000-4000-8000-000000000003' and requester_id='cd555555-0000-4000-8000-000000000002'),
  'Temporary custody of NIC until item return (where permitted)',
  'Legacy requests still record the option they selected'
);
select is(
  (select guarantee_options from public.browse_listings(p_search=>'Legacy guarantee fixture',p_type=>'rent') where title='Legacy guarantee fixture'),
  array['Temporary custody of CINEC Student ID until item return (where permitted)','Temporary custody of NIC until item return (where permitted)']::text[],
  'Browse keeps legacy implicit defaults visible'
);
select is(
  (select guarantee_options from public.browse_listings(p_search=>'No guarantee fixture',p_type=>'rent') where title='No guarantee fixture'),
  array[]::text[],
  'Browse respects an explicitly empty guarantee list'
);
reset role;
select set_config('request.jwt.claims','{"sub":"cd555555-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select lives_ok(
  $$update public.listings set guarantee_options_explicit=true,status='approved' where id='ce555555-0000-4000-8000-000000000004'$$,
  'The owner can save explicit guarantee choices'
);
select is(
  (select status from public.listings where id='ce555555-0000-4000-8000-000000000004'),
  'pending',
  'Changing implicit choices on a published listing sends it back to admin review'
);
select throws_ok(
  $$insert into public.listings(id,seller_id,title,category_id,listing_type,price,price_period,location,condition,status,guarantee_options,guarantee_options_explicit) values ('ce555555-0000-4000-8000-000000000005','cd555555-0000-4000-8000-000000000001','Too many guarantees',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','draft',array['a','b','c','d','e','f','g','h'],true)$$,
  '23514',
  'The database rejects more than seven total guarantee options'
);
select throws_ok(
  $$insert into public.listings(id,seller_id,title,category_id,listing_type,price,price_period,location,condition,status,guarantee_options,guarantee_options_explicit) values ('ce555555-0000-4000-8000-000000000006','cd555555-0000-4000-8000-000000000001','Too many custom guarantees',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','draft',array['a','b','c','d','e','f'],true)$$,
  '23514',
  'The database rejects more than five custom guarantee options'
);

reset role;
select * from finish();
rollback;
