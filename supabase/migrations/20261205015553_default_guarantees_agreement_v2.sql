-- Effective defaults apply to new requests without rewriting existing listings or consent.
create or replace function public.rental_agreement_clauses() returns jsonb language sql immutable set search_path='' as $body$ select '["I agree to return the item, with its listed accessories, by the return date shown above and to follow the selected guarantee.", "Only if the selected guarantee explicitly requires temporary custody of my NIC or CINEC Student ID, I agree to hand over that document at collection until I return the item. A visual-check-only option does not permit retention.", "The owner agrees to keep any entrusted document secure, not copy, photograph, upload or share it, and return it when the item is returned. A fee or damage dispute does not permit continued retention of an identity document.", "Do not use an ID-custody option where applicable law or the issuing institution prohibits it. The parties must choose another guarantee if custody is not permitted.", "Vikka does not verify identity documents, hold payments or guarantee item recovery. Online acceptance records agreement; it is not proof of physical handover or a guarantee of legal enforceability.", "Vikka is a platform that connects item owners and customers. Vikka does not receive, hold, verify, or safeguard identity documents, and is not a party to any document-custody arrangement between users. The owner is responsible for the safekeeping and prompt return of any document they receive. To the extent permitted by applicable law, Vikka is not responsible for loss, damage, misuse, or non-return of documents exchanged between users. Nothing in these terms excludes liability that cannot legally be excluded."]'::jsonb; $body$;
create or replace function public.guard_request_guarantee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_options text[]; v_type text;
begin
  if tg_op = 'UPDATE' then
    if new.selected_guarantee is distinct from old.selected_guarantee then
      raise exception 'The selected guarantee cannot be changed after submission' using errcode = '22023';
    end if;
    return new;
  end if;
  select guarantee_options, listing_type into v_options, v_type
    from public.listings where id = new.listing_id for share;
  if v_type = 'rent' then v_options := array['Temporary custody of CINEC Student ID until item return (where permitted)', 'Temporary custody of NIC until item return (where permitted)'] || coalesce(v_options, array[]::text[]); end if;
  new.selected_guarantee := nullif(btrim(new.selected_guarantee), '');
  if v_type = 'rent' and coalesce(cardinality(v_options), 0) > 0 then
    if new.selected_guarantee is null or not (new.selected_guarantee = any(v_options)) then
      raise exception 'Choose one of the guarantee options offered by the owner' using errcode = '22023';
    end if;
  elsif new.selected_guarantee is not null then
    raise exception 'This listing does not offer that guarantee option' using errcode = '22023';
  end if;
  new.listing_snapshot := coalesce(new.listing_snapshot, '{}'::jsonb)
    || jsonb_build_object('selected_guarantee', new.selected_guarantee);
  return new;
end; $$;
create or replace function public.guard_rental_agreement() returns trigger language plpgsql security definer set search_path = '' as $$
declare l public.listings%rowtype;
begin
 if tg_op='INSERT' then
   if new.request_type='rent' then
     if new.rental_agreement_version is distinct from 'rental-v2' then raise exception 'Accept the current rental agreement before sending a request' using errcode='22023'; end if;
     select * into l from public.listings where id=new.listing_id for share;
     new.customer_agreed_at:=now(); new.owner_agreed_at:=null;
     new.listing_snapshot:=new.listing_snapshot || jsonb_build_object('rental_agreement',jsonb_build_object(
       'version','rental-v2','clauses',public.rental_agreement_clauses(),'item',l.title,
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
   if (new.rental_agreement_version is null or new.rental_agreement_version not in ('rental-v1','rental-v2')) or new.customer_agreed_at is null or new.owner_agreed_at is null then
     raise exception 'Both parties must accept the current rental agreement. Older requests must be cancelled and sent again.' using errcode='22023';
   end if;
   new.agreed_terms:=new.agreed_terms || jsonb_build_object('rental_agreement',(new.listing_snapshot->'rental_agreement') || jsonb_build_object('owner_agreed_at',new.owner_agreed_at));
 end if;
 return new;
end; $$;
create or replace function public.respond_to_request(p_request_id uuid,p_decision text,p_note text,p_accept_agreement boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.requests%rowtype;
begin
 select * into r from public.requests where id=p_request_id;
 if not found or auth.uid() is distinct from r.owner_id then raise exception 'Only the listing owner can respond' using errcode='42501'; end if;
 if r.request_type='rent' and p_decision='accepted' then
   if p_accept_agreement is not true then raise exception 'Accept the rental agreement before accepting this request' using errcode='22023'; end if;
   if r.status='pending' then
     if (r.rental_agreement_version is null or r.rental_agreement_version not in ('rental-v1','rental-v2')) then raise exception 'This older request needs a new customer agreement. Ask the customer to cancel and send it again.' using errcode='22023'; end if;
     update public.requests set owner_agreed_at=coalesce(owner_agreed_at,now()) where id=p_request_id;
   end if;
 end if;
 return public.respond_to_request(p_request_id,p_decision,p_note);
end; $$;
revoke all on function public.respond_to_request(uuid,text,text,boolean) from public,anon;
grant execute on function public.respond_to_request(uuid,text,text,boolean) to authenticated;

