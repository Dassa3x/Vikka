-- New rentals require explicit, versioned customer and owner consent.
-- Historical rows are not backfilled. Legacy pending rentals must be re-requested.
alter table public.requests add column rental_agreement_version text,
 add column customer_agreed_at timestamptz, add column owner_agreed_at timestamptz;
create function public.rental_agreement_clauses() returns jsonb language sql immutable set search_path = '' as $body$
 select '["I agree to return the item, with its listed accessories, by the return date shown above and to follow the selected guarantee.", "Only if the selected guarantee explicitly requires temporary custody of my NIC or CINEC Student ID, I agree to hand over that document at collection until I return the item. A visual-check-only option does not permit retention.", "The owner agrees to keep any entrusted document secure, not copy, photograph, upload or share it, and return it when the item is returned. A fee or damage dispute does not permit continued retention of an identity document.", "Do not use an ID-custody option where applicable law or the issuing institution prohibits it. The parties must choose another guarantee if custody is not permitted.", "Vikka does not verify identity documents, hold payments or guarantee item recovery. Online acceptance records agreement; it is not proof of physical handover or a guarantee of legal enforceability."]'::jsonb;
$body$;
create function public.guard_rental_agreement() returns trigger language plpgsql security definer set search_path = '' as $$
declare l public.listings%rowtype;
begin
 if tg_op='INSERT' then
   if new.request_type='rent' then
     if new.rental_agreement_version is distinct from 'rental-v1' then raise exception 'Accept the current rental agreement before sending a request' using errcode='22023'; end if;
     select * into l from public.listings where id=new.listing_id for share;
     new.customer_agreed_at:=now(); new.owner_agreed_at:=null;
     new.listing_snapshot:=new.listing_snapshot || jsonb_build_object('rental_agreement',jsonb_build_object(
       'version','rental-v1','clauses',public.rental_agreement_clauses(),'item',l.title,
       'pickup_date',new.start_date,'return_date',new.end_date,'guarantee',new.selected_guarantee,
       'daily_price',l.price,'total',l.price*(new.end_date-new.start_date),'customer_agreed_at',now(),'owner_agreed_at',null));
   else new.rental_agreement_version:=null; new.customer_agreed_at:=null; new.owner_agreed_at:=null;
   end if; return new;
 end if;
 if new.rental_agreement_version is distinct from old.rental_agreement_version or new.customer_agreed_at is distinct from old.customer_agreed_at then
   raise exception 'Customer agreement evidence cannot be changed' using errcode='42501';
 end if;
 if new.owner_agreed_at is distinct from old.owner_agreed_at then
   if auth.uid() is distinct from old.owner_id or old.status<>'pending' or old.owner_agreed_at is not null or new.owner_agreed_at is null or old.customer_agreed_at is null then
     raise exception 'Only the owner can accept a pending rental agreement' using errcode='42501';
   end if;
   new.owner_agreed_at:=now();
 end if;
 if old.status='pending' and new.status='accepted' and new.request_type='rent' then
   if new.rental_agreement_version is distinct from 'rental-v1' or new.customer_agreed_at is null or new.owner_agreed_at is null then
     raise exception 'Both parties must accept the current rental agreement. Older requests must be cancelled and sent again.' using errcode='22023';
   end if;
   new.agreed_terms:=new.agreed_terms || jsonb_build_object('rental_agreement',(new.listing_snapshot->'rental_agreement') || jsonb_build_object('owner_agreed_at',new.owner_agreed_at));
 end if;
 return new;
end; $$;
create trigger requests_zzz_agreement_guard before insert or update on public.requests for each row execute function public.guard_rental_agreement();
revoke all on function public.guard_rental_agreement() from public,anon,authenticated;
create function public.submit_request(p_listing_id uuid,p_start_date date,p_end_date date,p_message text,p_selected_guarantee text,p_agreement_accepted boolean,p_agreement_version text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.requests%rowtype; u uuid:=auth.uid();
begin
 if u is null then raise exception 'Please log in to send a request' using errcode='42501'; end if;
 perform public.require_marketplace_access('send requests');
 insert into public.requests(listing_id,requester_id,start_date,end_date,message,selected_guarantee,rental_agreement_version)
 values(p_listing_id,u,p_start_date,p_end_date,nullif(btrim(coalesce(p_message,'')),''),p_selected_guarantee,case when p_agreement_accepted is true then p_agreement_version end)
 returning * into r;
 return public.request_action_json(r);
end; $$;
revoke all on function public.submit_request(uuid,date,date,text,text,boolean,text) from public,anon;
grant execute on function public.submit_request(uuid,date,date,text,text,boolean,text) to authenticated;
create function public.respond_to_request(p_request_id uuid,p_decision text,p_note text,p_accept_agreement boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.requests%rowtype;
begin
 select * into r from public.requests where id=p_request_id;
 if not found or auth.uid() is distinct from r.owner_id then raise exception 'Only the listing owner can respond' using errcode='42501'; end if;
 if r.request_type='rent' and p_decision='accepted' then
   if p_accept_agreement is not true then raise exception 'Accept the rental agreement before accepting this request' using errcode='22023'; end if;
   if r.status='pending' then
     if r.rental_agreement_version is distinct from 'rental-v1' then raise exception 'This older request needs a new customer agreement. Ask the customer to cancel and send it again.' using errcode='22023'; end if;
     update public.requests set owner_agreed_at=coalesce(owner_agreed_at,now()) where id=p_request_id;
   end if;
 end if;
 return public.respond_to_request(p_request_id,p_decision,p_note);
end; $$;
revoke all on function public.respond_to_request(uuid,text,text,boolean) from public,anon;
grant execute on function public.respond_to_request(uuid,text,text,boolean) to authenticated;

