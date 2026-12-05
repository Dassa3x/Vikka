-- TEST ONLY. Invoker adapters explicitly supply v2 consent to lifecycle fixtures.
-- Not a production RPC; no permissions or triggers are bypassed.
create schema if not exists test_support;
grant usage on schema test_support to anon,authenticated;
create function test_support.submit_request(p_listing_id uuid,p_start_date date default null,p_end_date date default null,p_message text default null) returns jsonb language plpgsql security invoker set search_path='' as $$
declare l public.listings%rowtype; g text; details jsonb;
begin
 select * into l from public.listings where id=p_listing_id;
 if l.listing_type='rent' then
 g:=l.guarantee_options[1];
 if not l.guarantee_options_explicit then
   g:=coalesce(g,'Temporary custody of NIC until item return (where permitted)');
 end if;
 details:=jsonb_build_object('item',l.title,'pickup_date',p_start_date,'return_date',p_end_date,'guarantee',g,'daily_price',l.price,'total',l.price*(p_end_date-p_start_date));
 end if;
 return public.submit_request(p_listing_id,p_start_date,p_end_date,p_message,g,true,'rental-v2',details);
end; $$;
create function test_support.respond_to_request(p_request_id uuid,p_decision text,p_note text default null) returns jsonb language sql security invoker set search_path='' as $$
 select public.respond_to_request(p_request_id,p_decision,p_note,true);
$$;
