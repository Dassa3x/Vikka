-- Current public-marketplace rule supersedes the original student-only policy.
begin;
select plan(17);
insert into auth.users(id,email,email_confirmed_at) values
 ('a6000000-0000-4000-8000-000000000001','personal@example.com',now()),
 ('a6000000-0000-4000-8000-000000000002','campus@student.cinec.edu',now()),
 ('a6000000-0000-4000-8000-000000000003','unconfirmed@example.com',null);
select ok(public.has_marketplace_access('a6000000-0000-4000-8000-000000000001'),'Confirmed personal email is eligible without registration');
select ok(public.has_marketplace_access('a6000000-0000-4000-8000-000000000002'),'Confirmed campus email is eligible without registration');
select ok(not public.has_marketplace_access('a6000000-0000-4000-8000-000000000003'),'Unconfirmed email is ineligible');
select ok(not public.has_marketplace_access(null),'Anonymous is ineligible');
select is((select count(*)::int from public.vikka_demo_accounts),0,'Schema reconstruction provisions no demo accounts');
select set_config('request.jwt.claims','{"sub":"a6000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is((public.my_marketplace_eligibility()->>'eligible'),'true','Personal account reports eligible');
select is((public.my_marketplace_eligibility()->>'registration_no_set'),'false','Registration is optional');
select is((public.my_marketplace_eligibility()->>'campus_coming_soon'),'true','Campus verification explicitly unavailable');
select throws_ok($$select public.grant_demo_access('a6000000-0000-4000-8000-000000000003',null)$$,'42501','Buyer cannot grant demo access');
select throws_ok($$select public.revoke_demo_access('a6000000-0000-4000-8000-000000000003')$$,'42501','Buyer cannot revoke demo access');
select throws_ok($$select * from public.vikka_demo_accounts$$,'42501','Demo registry inaccessible to clients');
select lives_ok($$insert into public.listings(seller_id,title,category_id,listing_type,price,location,condition,status) values('a6000000-0000-4000-8000-000000000001','Personal listing',(select id from public.categories limit 1),'sell',100,'Malabe','Good','draft')$$,'Confirmed personal owner can create a listing');
reset role;
select set_config('request.jwt.claims','{"sub":"a6000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
select is((public.my_marketplace_eligibility()->>'eligible'),'false','Unconfirmed account reports ineligible');
select throws_ok($$insert into public.listings(seller_id,title,category_id,listing_type,price,location,condition,status) values('a6000000-0000-4000-8000-000000000003','Blocked',(select id from public.categories limit 1),'sell',100,'Malabe','Good','draft')$$,'42501','Unconfirmed owner cannot create listing');
select throws_ok($$select public.set_my_registration_no('TEST/001')$$,'42501','Registration cannot bypass confirmation');
reset role;
update public.user_roles set role='admin' where user_id='a6000000-0000-4000-8000-000000000003';
select ok(not public.has_marketplace_access('a6000000-0000-4000-8000-000000000003'),'Admin role does not bypass email confirmation');
set local role anon;
select throws_ok($$select public.my_marketplace_eligibility()$$,'42501','Guest cannot inspect account state');
reset role;
select * from finish();
rollback;
