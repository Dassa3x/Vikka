begin;
select plan(18);
insert into auth.users(id,email,email_confirmed_at) values
 ('aa555555-0000-4000-8000-000000000001','owner@example.com',now()),
 ('aa555555-0000-4000-8000-000000000002','customer@example.com',now()),
 ('aa555555-0000-4000-8000-000000000003','outsider@example.com',now());
insert into public.listings(id,seller_id,title,category_id,listing_type,price,price_period,location,condition,status,guarantee_options)
values('bb555555-0000-4000-8000-000000000001','aa555555-0000-4000-8000-000000000001','Consent fixture',(select id from public.categories limit 1),'rent',100,'day','Malabe','Good','approved',array['Refundable deposit']);
select set_config('test.start',((now() at time zone 'Asia/Colombo')::date+2)::text,true);
select set_config('test.end',((now() at time zone 'Asia/Colombo')::date+4)::text,true);
select set_config('test.guarantee','Temporary custody of NIC until item return (where permitted)',true);
select set_config('test.details',jsonb_build_object('item','Consent fixture','pickup_date',current_setting('test.start'),'return_date',current_setting('test.end'),'guarantee',current_setting('test.guarantee'),'daily_price',100,'total',200)::text,true);
select set_config('request.jwt.claims','{"sub":"aa555555-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
select throws_ok($$select public.submit_request('bb555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,null)$$,'22023','Legacy RPC cannot bypass guarantee');
select throws_ok($$select public.submit_request('bb555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,null,current_setting('test.guarantee'))$$,'22023','Five-argument RPC cannot bypass consent');
select ok(not has_function_privilege('authenticated','public.submit_request(uuid,date,date,text,text,boolean,text)','EXECUTE'),'Internal helper cannot bypass displayed details');
select throws_ok($$select public.submit_request('bb555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,null,current_setting('test.guarantee'),false,'rental-v2',current_setting('test.details')::jsonb)$$,'22023','False customer consent refused');
select throws_ok($$select public.submit_request('bb555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,null,current_setting('test.guarantee'),true,'rental-v1',current_setting('test.details')::jsonb)$$,'22023','Old version refused for new requests');
select throws_ok($$select public.submit_request('bb555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,null,current_setting('test.guarantee'),true,'rental-v2','{}')$$,'22023','Stale details refused');
select set_config('test.request',(public.submit_request('bb555555-0000-4000-8000-000000000001',current_setting('test.start')::date,current_setting('test.end')::date,null,current_setting('test.guarantee'),true,'rental-v2',current_setting('test.details')::jsonb)->>'id'),true);
select is((select rental_agreement_version from public.requests where id=current_setting('test.request')::uuid),'rental-v2','Current version recorded');
select is((select jsonb_array_length(listing_snapshot->'rental_agreement'->'clauses') from public.requests where id=current_setting('test.request')::uuid),6,'Six clauses frozen');
select ok((select customer_agreed_at is not null and owner_agreed_at is null from public.requests where id=current_setting('test.request')::uuid),'Server records customer consent only');
select throws_ok($$select public.request_contact_details(current_setting('test.request')::uuid)$$,'22023','Pending contacts hidden');
select throws_ok($$select public.respond_to_request(current_setting('test.request')::uuid,'accepted',null,true)$$,'42501','Customer cannot accept own request');
reset role;
select set_config('request.jwt.claims','{"sub":"aa555555-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select throws_ok($$select public.respond_to_request(current_setting('test.request')::uuid,'accepted',null)$$,'22023','Legacy owner RPC cannot bypass owner consent');
select throws_ok($$select public.respond_to_request(current_setting('test.request')::uuid,'accepted',null,false)$$,'22023','False owner consent refused');
select is(public.respond_to_request(current_setting('test.request')::uuid,'accepted',null,true)->>'status','accepted','Owner explicitly accepts');
select ok((select owner_agreed_at is not null and agreed_terms->'rental_agreement'->>'version'='rental-v2' from public.requests where id=current_setting('test.request')::uuid),'Owner evidence recorded with frozen terms');
select lives_ok($$select public.request_contact_details(current_setting('test.request')::uuid)$$,'Accepted participant can access contacts');
reset role;
select set_config('request.jwt.claims','{"sub":"aa555555-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select throws_ok($$select public.request_contact_details(current_setting('test.request')::uuid)$$,'42501','Unrelated user cannot access accepted contacts');
select throws_ok($$select public.respond_to_request(current_setting('test.request')::uuid,'accepted',null,true)$$,'42501','Unrelated user cannot accept');
reset role;
select * from finish();
rollback;
