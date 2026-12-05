-- Reconstructed from staging schema, without copying any account data.
create or replace function public.is_regular_account(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select p_user_id is not null and exists(select 1 from auth.users u where u.id=p_user_id and u.email_confirmed_at is not null);
$$;
create or replace function public.has_marketplace_access(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$ select public.is_regular_account(p_user_id); $$;
create or replace function public.require_marketplace_access(p_action text) returns void language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid := (select auth.uid()); begin
 if v_uid is null then raise exception 'You must be logged in to %',p_action using errcode='42501'; end if;
 if not public.has_marketplace_access(v_uid) then raise exception 'Confirm your email address before you %',p_action using errcode='42501',hint='email_confirmation'; end if;
end; $$;
revoke all on function public.is_regular_account(uuid),public.has_marketplace_access(uuid),public.require_marketplace_access(text) from public,anon,authenticated;
create or replace function public.my_marketplace_eligibility() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid := (select auth.uid()); v_email text; v_confirmed_at timestamptz; v_registration_no text; v_role text; v_regular boolean; v_campus boolean;
begin
 if v_uid is null then raise exception 'You must be logged in to check your account state' using errcode='42501'; end if;
 select u.email,u.email_confirmed_at into v_email,v_confirmed_at from auth.users u where u.id=v_uid;
 select p.registration_no into v_registration_no from public.profiles p where p.id=v_uid;
 select ur.role into v_role from public.user_roles ur where ur.user_id=v_uid;
 v_regular:=public.is_regular_account(v_uid); v_campus:=public.is_eligible_student(v_uid);
 return jsonb_build_object('eligible',v_regular,'email_confirmed',v_confirmed_at is not null,'admin_exempt',coalesce(v_role='admin',false),'campus_verified',v_campus,'campus_coming_soon',true,'demo_access',public.is_demo_account(v_uid),'demo_admin',public.is_demo_admin(v_uid),'role',coalesce(v_role,'buyer'),'email',coalesce(v_email,''),'student_email',public.is_student_email(v_email),'student_eligible',v_campus,'registration_no_set',v_registration_no is not null);
end; $$;
revoke all on function public.my_marketplace_eligibility() from public,anon,authenticated;
grant execute on function public.my_marketplace_eligibility() to authenticated;
create or replace function public.approved_listing_seller_status(p_listing_ids uuid[]) returns table(listing_id uuid,seller_confirmed_student boolean) language sql stable security definer set search_path='' as $$
 select l.id,public.is_eligible_student(l.seller_id) from public.listings l where l.id=any(p_listing_ids) and l.status='approved';
$$;
revoke all on function public.approved_listing_seller_status(uuid[]) from public;
grant execute on function public.approved_listing_seller_status(uuid[]) to anon,authenticated;
create or replace function public.set_my_registration_no(p_registration_no text) returns text language plpgsql security definer set search_path='' as $$
declare v_uid uuid := (select auth.uid()); begin
 if v_uid is null then raise exception 'You must be logged in to save a registration number' using errcode='42501'; end if;
 raise exception 'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.' using errcode='42501',hint='campus_coming_soon';
end; $$;
revoke all on function public.set_my_registration_no(text) from public,anon,authenticated;
grant execute on function public.set_my_registration_no(text) to authenticated;
