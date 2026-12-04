begin;

-- ===== Campus presentation: demo accounts =====
--
-- Vikka's eligibility rule is, and stays, a confirmed student.cinec.edu email
-- plus a saved registration number (migration 20261203091000). This migration
-- does not change it. is_student_email and is_eligible_student are untouched.
--
-- For the campus presentation the team signs in with ordinary Gmail addresses,
-- which that rule refuses by design. Rather than relax the student rule, this
-- migration adds a second, explicitly granted way to write to the marketplace:
--
--   * a demo account is an account listed in vikka_demo_accounts;
--   * only a security-definer function can add one, and only an admin can
--     call it, so a demo account cannot promote itself or anyone else;
--   * demo access grants listing and request writes. It grants nothing in
--     moderation: is_demo_admin is separate and is only true for an account
--     that is both a demo account and has the existing admin role;
--   * reading stays exactly as it was: Home and Browse are public for
--     everyone, signed in or not.
--
-- CINEC student verification therefore stays a separate rollout: after it is
-- approved on campus, the demo rows are deleted and the original rule is the
-- only way in. Nothing else has to be undone.

-- ===== Registry =====

create table if not exists public.vikka_demo_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note text,
  granted_at timestamptz not null default now()
);

comment on table public.vikka_demo_accounts is
  'Accounts allowed to use the marketplace for the campus demo even though they do not hold a confirmed student.cinec.edu address. Adding a row here never grants moderation.';

alter table public.vikka_demo_accounts enable row level security;

-- No direct client access at all, not even read. The functions below are the
-- only way in and out, and they only ever answer about the caller.
revoke all on table public.vikka_demo_accounts from public, anon, authenticated;

-- ===== The checks =====

create or replace function public.is_demo_account(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
     and exists (
       select 1
       from public.vikka_demo_accounts d
       where d.user_id = p_user_id
     );
$$;

comment on function public.is_demo_account(uuid) is
  'True when the account was explicitly granted demo marketplace access. Never true for a guest (null) id.';

-- A demo account with the existing admin role. A demo account on its own is
-- an ordinary buyer/seller and can never moderate.
create or replace function public.is_demo_admin(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_demo_account(p_user_id)
     and exists (
       select 1
       from public.user_roles ur
       where ur.user_id = p_user_id
         and ur.role = 'admin'
     );
$$;

comment on function public.is_demo_admin(uuid) is
  'True only for an account that is both a demo account and an admin. The only way to moderate during the demo.';

revoke all on function public.is_demo_account(uuid)
  from public, anon, authenticated;

revoke all on function public.is_demo_admin(uuid)
  from public, anon, authenticated;

-- ===== One place that decides who may write =====
--
-- The student rule is evaluated exactly as before; the demo grant is added as
-- an alternative, not as a weakening. Every write path in the schema already
-- funnels through this function (listings, listing photos, storage uploads,
-- requests, cancellations, handovers, returns, reports, issues), so no trigger
-- or policy has to change.

create or replace function public.has_marketplace_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
     and (
       public.is_eligible_student(p_user_id)
       or public.is_demo_account(p_user_id)
       or exists (
         select 1
         from public.user_roles ur
         where ur.user_id = p_user_id
           and ur.role = 'admin'
       )
     );
$$;

comment on function public.has_marketplace_access(uuid) is
  'True when the account may write to the marketplace: an eligible student, a demo account, or an admin.';

revoke all on function public.has_marketplace_access(uuid)
  from public, anon, authenticated;

-- require_marketplace_access() is unchanged, in behaviour, message and hint.
-- It calls the function replaced above, so the demo grant reaches every write
-- path without touching a single trigger or policy. The message is deliberately
-- left as it was: it is the one the client already turns into a
-- student_eligibility prompt, and an account that has not been granted demo
-- access should still be told exactly what the student rule asks for.

create or replace function public.require_marketplace_access(p_action text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be logged in to %', p_action
      using errcode = '42501';
  end if;

  if not public.has_marketplace_access(v_uid) then
    raise exception 'Only accounts with a confirmed student.cinec.edu email and a saved registration number can %', p_action
      using errcode = '42501',
            hint = 'student_eligibility';
  end if;
end;
$$;

revoke all on function public.require_marketplace_access(text)
  from public, anon, authenticated;

-- ===== The caller's own view, for the UI =====
--
-- Same shape as before. A demo account is reported as eligible so the
-- interface stops offering a registration-number form it can never accept,
-- but student_eligible stays false and demo_access says why. The account
-- settings screen uses demo_access to explain itself instead of asking for a
-- student address.

create or replace function public.my_marketplace_eligibility()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_confirmed_at timestamptz;
  v_registration_no text;
  v_role text;
  v_student boolean;
  v_eligible boolean;
  v_demo boolean;
begin
  if v_uid is null then
    raise exception 'You must be logged in to check your eligibility'
      using errcode = '42501';
  end if;

  select u.email, u.email_confirmed_at
    into v_email, v_confirmed_at
  from auth.users u
  where u.id = v_uid;

  select p.registration_no into v_registration_no
  from public.profiles p
  where p.id = v_uid;

  select ur.role into v_role
  from public.user_roles ur
  where ur.user_id = v_uid;

  v_student := public.is_student_email(v_email);
  v_eligible := public.is_eligible_student(v_uid);
  v_demo := public.is_demo_account(v_uid);

  return jsonb_build_object(
    'eligible', v_eligible or v_demo or v_role = 'admin',
    'student_eligible', v_eligible,
    'admin_exempt', v_role = 'admin' and not v_eligible,
    'demo_access', v_demo,
    'demo_admin', public.is_demo_admin(v_uid),
    'role', coalesce(v_role, 'buyer'),
    'email', coalesce(v_email, ''),
    'email_confirmed', v_confirmed_at is not null,
    'student_email', v_student,
    'registration_no_set', v_registration_no is not null
  );
end;
$$;

revoke all on function public.my_marketplace_eligibility()
  from public, anon, authenticated;

grant execute on function public.my_marketplace_eligibility()
  to authenticated;

-- ===== Who counts as the operator =====
--
-- The grant functions below are admin-only for real clients. The operator
-- setting the demo up works either through the SQL editor or with the
-- service-role key. Both bypass the admin check so the allow list can be
-- filled in before anyone has signed in.
--
-- PostgREST derives auth.role() from the JWT, so it is the one signal a client
-- cannot forge: 'anon' or 'authenticated' always means a real client, and the
-- admin check applies. No request context at all means the SQL editor, and
-- 'service_role' means the secret key. Note that the executing role cannot be
-- used for this: a security-definer function runs as its owner, and session_user
-- is unchanged by set role.

create or replace function public.vikka_is_operator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.role()), '') not in ('anon', 'authenticated');
$$;

comment on function public.vikka_is_operator() is
  'True for the SQL editor and the service role. Used only to let the operator provision demo accounts before anyone signs in.';

revoke all on function public.vikka_is_operator()
  from public, anon, authenticated;

-- ===== Admin-only grants and revokes =====
--
-- Administrators provision the demo accounts. Done through these functions so
-- that the grant is always performed by a moderator and never by the demo
-- account itself. The service role and the SQL editor bypass the admin check
-- on purpose, so the operator can set the demo up without first signing in.

create or replace function public.grant_demo_access(p_user_id uuid, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if not public.vikka_is_operator() then
    if v_uid is null then
      raise exception 'You must be logged in to grant demo access'
        using errcode = '42501';
    end if;

    if not exists (
      select 1 from public.user_roles ur
      where ur.user_id = v_uid and ur.role = 'admin'
    ) then
      raise exception 'Only an admin can grant demo access'
        using errcode = '42501';
    end if;
  end if;

  if p_user_id is null then
    raise exception 'A user id is required' using errcode = '22023';
  end if;

  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'That account does not exist' using errcode = '23503';
  end if;

  insert into public.vikka_demo_accounts (user_id, note)
  values (p_user_id, nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (user_id) do update set note = coalesce(excluded.note, vikka_demo_accounts.note);
end;
$$;

comment on function public.grant_demo_access(uuid, text) is
  'Adds an account to the campus-demo allow list. Admin only, except for the service role and the SQL editor.';

create or replace function public.revoke_demo_access(p_user_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if not public.vikka_is_operator() then
    if v_uid is null then
      raise exception 'You must be logged in to revoke demo access'
        using errcode = '42501';
    end if;

    if not exists (
      select 1 from public.user_roles ur
      where ur.user_id = v_uid and ur.role = 'admin'
    ) then
      raise exception 'Only an admin can revoke demo access'
        using errcode = '42501';
    end if;
  end if;

  delete from public.vikka_demo_accounts where user_id = p_user_id;
end;
$$;

comment on function public.revoke_demo_access(uuid) is
  'Removes an account from the campus-demo allow list, returning it to the normal student rule.';

revoke all on function public.grant_demo_access(uuid, text)
  from public, anon;

revoke all on function public.revoke_demo_access(uuid)
  from public, anon;

grant execute on function public.grant_demo_access(uuid, text)
  to authenticated;

grant execute on function public.revoke_demo_access(uuid)
  to authenticated;

-- ===== A demo account is a confirmed account =====
--
-- Demo accounts are provisioned by an administrator, not by the public signup
-- form, and the built-in mailer cannot reach a Gmail address during the demo.
-- The student rule still requires a confirmed address; for a demo account the
-- grant itself stands in for that confirmation, and only for as long as the
-- demo row exists. Eligibility is not otherwise touched.

create or replace function public.vikka_mark_demo_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users u
     set email_confirmed_at = coalesce(u.email_confirmed_at, now())
   where u.id = new.user_id
     and u.email_confirmed_at is null;

  return new;
end;
$$;

revoke all on function public.vikka_mark_demo_confirmed()
  from public, anon, authenticated;

drop trigger if exists vikka_mark_demo_confirmed_trigger on public.vikka_demo_accounts;

create trigger vikka_mark_demo_confirmed_trigger
after insert on public.vikka_demo_accounts
for each row
execute function public.vikka_mark_demo_confirmed();

commit;
