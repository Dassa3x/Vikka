-- Schema-only reconstruction of the applied staging migration.
-- Deliberately excludes account provisioning, credentials, role grants and data.
create table public.vikka_demo_accounts (
 user_id uuid primary key references auth.users(id) on delete cascade,
 note text,
 granted_at timestamptz not null default now()
);
alter table public.vikka_demo_accounts enable row level security;
revoke all on public.vikka_demo_accounts from public,anon,authenticated,service_role;
grant truncate,references,trigger on public.vikka_demo_accounts to service_role;
create or replace function public.is_demo_account(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select p_user_id is not null and exists(select 1 from public.vikka_demo_accounts d where d.user_id=p_user_id);
$$;
create or replace function public.is_demo_admin(p_user_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_demo_account(p_user_id) and exists(select 1 from public.user_roles ur where ur.user_id=p_user_id and ur.role='admin');
$$;
revoke all on function public.is_demo_account(uuid),public.is_demo_admin(uuid) from public,anon,authenticated;
-- Operator/admin maintenance definitions only; this migration calls none of them.
create or replace function public.vikka_is_operator() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select auth.role()),'') not in ('anon','authenticated');
$$;
create or replace function public.vikka_mark_demo_confirmed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update auth.users u set email_confirmed_at=coalesce(u.email_confirmed_at,now()) where u.id=new.user_id and u.email_confirmed_at is null;
 return new;
end; $$;
create trigger vikka_mark_demo_confirmed_trigger after insert on public.vikka_demo_accounts for each row execute function public.vikka_mark_demo_confirmed();
create or replace function public.grant_demo_access(p_user_id uuid,p_note text default null) returns void language plpgsql security definer set search_path='' as $$
declare v_uid uuid := (select auth.uid()); begin
 if not public.vikka_is_operator() then
  if v_uid is null then raise exception 'You must be logged in to grant demo access' using errcode='42501'; end if;
  if not exists(select 1 from public.user_roles ur where ur.user_id=v_uid and ur.role='admin') then raise exception 'Only an admin can grant demo access' using errcode='42501'; end if;
 end if;
 if p_user_id is null then raise exception 'A user id is required' using errcode='22023'; end if;
 if not exists(select 1 from auth.users u where u.id=p_user_id) then raise exception 'That account does not exist' using errcode='23503'; end if;
 insert into public.vikka_demo_accounts(user_id,note) values(p_user_id,nullif(btrim(coalesce(p_note,'')),'')) on conflict(user_id) do update set note=coalesce(excluded.note,vikka_demo_accounts.note);
end; $$;
create or replace function public.revoke_demo_access(p_user_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare v_uid uuid := (select auth.uid()); begin
 if not public.vikka_is_operator() then
  if v_uid is null then raise exception 'You must be logged in to revoke demo access' using errcode='42501'; end if;
  if not exists(select 1 from public.user_roles ur where ur.user_id=v_uid and ur.role='admin') then raise exception 'Only an admin can revoke demo access' using errcode='42501'; end if;
 end if;
 delete from public.vikka_demo_accounts where user_id=p_user_id;
end; $$;
revoke all on function public.vikka_is_operator(),public.vikka_mark_demo_confirmed(),public.grant_demo_access(uuid,text),public.revoke_demo_access(uuid) from public,anon,authenticated;
grant execute on function public.grant_demo_access(uuid,text),public.revoke_demo_access(uuid) to authenticated;
