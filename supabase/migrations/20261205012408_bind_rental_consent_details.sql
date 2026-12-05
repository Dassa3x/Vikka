-- Bind acceptance to the details actually displayed, not silently changed terms.
create function public.submit_request(p_listing_id uuid,p_start_date date,p_end_date date,p_message text,p_selected_guarantee text,p_agreement_accepted boolean,p_agreement_version text,p_agreement_details jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.listings%rowtype; expected jsonb;
begin
 select * into l from public.listings where id=p_listing_id for share;
 if l.listing_type='rent' then
   expected:=jsonb_build_object('item',l.title,'pickup_date',p_start_date,'return_date',p_end_date,'guarantee',nullif(btrim(p_selected_guarantee),''),'daily_price',l.price,'total',l.price*(p_end_date-p_start_date));
   if p_agreement_details is distinct from expected then raise exception 'The rental details changed. Reload the listing and review the agreement again.' using errcode='22023'; end if;
 end if;
 return public.submit_request(p_listing_id,p_start_date,p_end_date,p_message,p_selected_guarantee,p_agreement_accepted,p_agreement_version);
end; $$;
revoke all on function public.submit_request(uuid,date,date,text,text,boolean,text) from authenticated;
revoke all on function public.submit_request(uuid,date,date,text,text,boolean,text,jsonb) from public,anon;
grant execute on function public.submit_request(uuid,date,date,text,text,boolean,text,jsonb) to authenticated;
