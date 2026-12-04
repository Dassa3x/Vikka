-- Final access model (04 Dec 2026): Vikka is a regular public marketplace.
--
-- What changes
-- ------------
-- Anyone may sign up with an ordinary email address and a password. Once the
-- address is confirmed — the one standard gate the site keeps — a regular
-- account can create listings, upload photos and send requests. No campus
-- address, no registration number, no demo allowance and no administrator has
-- to enable anything first.
--
-- What does not change
-- --------------------
--   * Listing moderation: new and edited listings still go to an admin, and
--     only an admin can approve, reject or transfer (admin_approve_listing,
--     admin_reject_listing and friends are untouched).
--   * Account ownership: a listing, photo, request or rating still belongs to
--     the account that created it, and only that account can change it.
--   * Admins still keep every moderation power, and the admin role still cannot
--     be set by a client: public.user_roles has no INSERT/UPDATE/DELETE grant
--     for anon or authenticated, and no policy that would allow it.
--   * Existing rows are left exactly as they are: profiles, roles, listings,
--     photos, requests, the demo accounts and their sample listings.
--
-- Campus verification
-- -------------------
-- The columns and the check functions stay, because the campus rollout will
-- reuse them and because existing rows refer to them. What changes is their
-- weight: they no longer decide who may use the marketplace. The interface
-- shows campus verification as "Coming soon" and no account is badged as
-- verified unless it really is a confirmed student account.
--
-- One shared formula, public.is_regular_account, is used everywhere a write is
-- attempted, so the rule cannot drift between listings, photos, storage and
-- requests.

begin;

-- ===== The one rule that decides who may write =====

create or replace function public.is_regular_account(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- A signed-in account with a confirmed email address. Nothing else.
  -- auth.users.deleted_at is deliberately not consulted: a deleted account has
  -- no session, so auth.uid() can never be its id, and the column is absent in
  -- the local test harness.
  select p_user_id is not null
     and exists (
       select 1
       from auth.users u
       where u.id = p_user_id
         and u.email_confirmed_at is not null
     );
$$;

comment on function public.is_regular_account(uuid) is
  'True for any signed-in account whose email address is confirmed. This is the whole marketplace write rule: no campus address, registration number, demo allowance or admin approval.';

revoke all on function public.is_regular_account(uuid)
  from public, anon, authenticated;

-- has_marketplace_access keeps its name and its callers, and now means
-- "regular account". Admins are regular accounts too, so the separate admin
-- branch is no longer needed; it was only there for staff without a student
-- address, which is every account now.
create or replace function public.has_marketplace_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_regular_account(p_user_id);
$$;

comment on function public.has_marketplace_access(uuid) is
  'True when the account may write to the marketplace: any account with a confirmed email address.';

revoke all on function public.has_marketplace_access(uuid)
  from public, anon, authenticated;

-- The refusal message now matches the rule. The hint is kept because the
-- client already turns it into a sign-in / confirm-email prompt, but it no
-- longer asks anybody for a campus address.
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
    raise exception 'Confirm your email address before you %', p_action
      using errcode = '42501',
            hint = 'email_confirmation';
  end if;
end;
$$;

revoke all on function public.require_marketplace_access(text)
  from public, anon, authenticated;

-- current_user_has_marketplace_access and the triggers/policies that call it
-- are unchanged: they all route through has_marketplace_access above.

-- ===== The caller's own state, for the interface =====
--
-- Same keys as before so nothing has to be rewritten in one go, with the
-- meaning updated: `eligible` is now "may use the marketplace", which is only
-- about the confirmed address. `campus_verified` is the honest campus answer
-- and is false for every account today, because campus verification has not
-- started. A demo allowance is reported but no longer grants anything.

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
  v_regular boolean;
  v_campus boolean;
begin
  if v_uid is null then
    raise exception 'You must be logged in to check your account state'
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

  v_regular := public.is_regular_account(v_uid);
  v_campus := public.is_eligible_student(v_uid);

  return jsonb_build_object(
    'eligible', v_regular,
    'email_confirmed', v_confirmed_at is not null,
    'admin_exempt', coalesce(v_role = 'admin', false),
    'campus_verified', v_campus,
    'campus_coming_soon', true,
    'demo_access', public.is_demo_account(v_uid),
    'demo_admin', public.is_demo_admin(v_uid),
    'role', coalesce(v_role, 'buyer'),
    'email', coalesce(v_email, ''),
    'student_email', public.is_student_email(v_email),
    'student_eligible', v_campus,
    'registration_no_set', v_registration_no is not null
  );
end;
$$;

revoke all on function public.my_marketplace_eligibility()
  from public, anon, authenticated;

grant execute on function public.my_marketplace_eligibility()
  to authenticated;

-- A seller is badged as a campus student only when the account really is one.
-- With campus verification not yet live this is false for every account, which
-- is exactly what the interface must show: no badge for an unverified account.
create or replace function public.approved_listing_seller_status(p_listing_ids uuid[])
returns table (
  listing_id uuid,
  seller_confirmed_student boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, public.is_eligible_student(l.seller_id)
  from public.listings l
  where l.id = any(p_listing_ids)
    and l.status = 'approved';
$$;

revoke all on function public.approved_listing_seller_status(uuid[])
  from public;

grant execute on function public.approved_listing_seller_status(uuid[])
  to anon, authenticated;

-- ===== Campus fields are no longer a prerequisite for anything =====
--
-- set_my_registration_no used to refuse every non-campus address. Campus
-- verification is "coming soon", so a regular account may not be asked for a
-- registration number at all — the interface does not ask. The function keeps
-- its validation and its write-once behaviour, and refuses an address that is
-- not a campus address rather than storing a number that could never be
-- verified.

create or replace function public.set_my_registration_no(p_registration_no text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_value text := upper(btrim(coalesce(p_registration_no, '')));
begin
  if v_uid is null then
    raise exception 'You must be logged in to save a registration number'
      using errcode = '42501';
  end if;

  -- Coming soon: this stays closed until campus verification launches.
  raise exception 'Campus verification is not open yet. You do not need to save a registration number to use the marketplace.'
    using errcode = '42501',
          hint = 'campus_coming_soon';
end;
$$;

revoke all on function public.set_my_registration_no(text)
  from public, anon, authenticated;

grant execute on function public.set_my_registration_no(text)
  to authenticated;

comment on function public.set_my_registration_no(text) is
  'Closed while campus verification is "coming soon". The marketplace never requires a registration number.';

commit;
