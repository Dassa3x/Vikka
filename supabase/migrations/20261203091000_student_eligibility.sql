-- Day 1 (03 Dec 2026) - Malsha: student eligibility for marketplace writes.
--
-- Review finding (PR #16, student eligibility): nothing in the database
-- required a student account. Any confirmed address could create listings,
-- upload photos and send requests, and nothing checked the email domain or
-- the registration number.
--
-- Rule enforced here, from trusted account data only:
--   an account may write to the marketplace when
--     1. auth.users.email_confirmed_at is not null, and
--     2. auth.users.email is on the exact domain student.cinec.edu, and
--     3. public.profiles.registration_no is set.
--   auth.users.email is never taken from user metadata (the student can edit
--   that). registration_no can only be written through
--   public.set_my_registration_no, which now also requires 1 and 2.
--
-- Where it applies (marketplace write boundaries):
--   * public.listings            - INSERT and UPDATE
--   * public.listing_images      - INSERT, UPDATE and DELETE
--   * storage.objects            - upload and delete in the listing-review bucket
--   * public.requests            - submit_request, respond_to_request, cancel_request
-- Reading is unchanged: guests and signed-in users can still browse approved
-- listings and their photos.
--
-- Admin exception: an account whose public.user_roles.role is 'admin' may
-- always write. The role is assigned by a trusted operator and cannot be set
-- by a client, so moderation and administration keep working for staff
-- accounts that do not have a student address.
--
-- Unconfirmed accounts and email changes are evaluated at the moment of the
-- write, from the current auth.users row. A pending email change has no
-- effect until the new address is confirmed; changing to a personal address
-- removes eligibility for new writes without touching existing data.
--
-- The rule is a hard filter, not a label: the frontend only mirrors it to
-- explain the state. The functions are security definer so that the check
-- reads auth.users; they are revoked from clients and used by triggers,
-- policies and the request functions.

begin;

-- ===== Trusted account checks =====

create or replace function public.is_student_email(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  -- Exact domain only: no sub-domains, no look-alikes, no extra '@'.
  select p_email is not null
     and p_email ~* '^[^@[:space:]]+@student\.cinec\.edu$';
$$;

comment on function public.is_student_email(text) is
  'True only for an address on the exact domain student.cinec.edu (case-insensitive).';

create or replace function public.is_eligible_student(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
     and exists (
       select 1
       from auth.users u
       join public.profiles p on p.id = u.id
       where u.id = p_user_id
         and u.email_confirmed_at is not null
         and public.is_student_email(u.email)
         and p.registration_no is not null
         and p.registration_no ~ '^[A-Z0-9/-]{4,40}$'
     );
$$;

comment on function public.is_eligible_student(uuid) is
  'True when the account has a confirmed student.cinec.edu email and a registration number saved through set_my_registration_no.';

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
       or exists (
         select 1
         from public.user_roles ur
         where ur.user_id = p_user_id
           and ur.role = 'admin'
       )
     );
$$;

comment on function public.has_marketplace_access(uuid) is
  'True when the account may write to the marketplace: an eligible student, or an admin.';

-- Raises unless the caller may write. p_action completes the sentence
-- "Only accounts ... can <action>"; it is always a constant from this file.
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

revoke all on function public.is_student_email(text)
  from public, anon, authenticated;

revoke all on function public.is_eligible_student(uuid)
  from public, anon, authenticated;

revoke all on function public.has_marketplace_access(uuid)
  from public, anon, authenticated;

revoke all on function public.require_marketplace_access(text)
  from public, anon, authenticated;

-- The same check for the caller's own account, for row-level security
-- policies (which run with the caller's privileges). A client can only ask
-- about itself.
create or replace function public.current_user_has_marketplace_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_marketplace_access((select auth.uid()));
$$;

revoke all on function public.current_user_has_marketplace_access()
  from public, anon;

grant execute on function public.current_user_has_marketplace_access()
  to authenticated;

-- ===== Listings =====

create or replace function public.listings_require_marketplace_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only the two client roles are subject to the rule. A request always
  -- carries a JWT role claim; migrations, the SQL editor, the service key
  -- and security-definer functions (moderation, status resets) do not.
  if coalesce((select auth.role()), '') not in ('anon', 'authenticated') then
    return new;
  end if;

  perform public.require_marketplace_access(
    case when tg_op = 'INSERT' then 'create a listing' else 'change a listing' end
  );

  return new;
end;
$$;

revoke all on function public.listings_require_marketplace_access()
  from public, anon, authenticated;

drop trigger if exists listings_require_marketplace_access_trigger on public.listings;

create trigger listings_require_marketplace_access_trigger
before insert or update on public.listings
for each row
execute function public.listings_require_marketplace_access();

-- ===== Listing photos =====

create or replace function public.listing_images_require_marketplace_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.role()), '') not in ('anon', 'authenticated') then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  perform public.require_marketplace_access('add or remove listing photos');

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

revoke all on function public.listing_images_require_marketplace_access()
  from public, anon, authenticated;

drop trigger if exists listing_images_require_marketplace_access_trigger on public.listing_images;

create trigger listing_images_require_marketplace_access_trigger
before insert or update or delete on public.listing_images
for each row
execute function public.listing_images_require_marketplace_access();

-- ===== Storage: upload and delete in the private photo bucket =====

drop policy if exists listing_storage_insert_own on storage.objects;

create policy listing_storage_insert_own
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 3
  and (storage.foldername(name))[3] not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1
    from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved')
  )
);

drop policy if exists listing_storage_delete_own on storage.objects;

create policy listing_storage_delete_own
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 3
  and (storage.foldername(name))[3] not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1
    from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved')
  )
);

-- ===== Registration number: only a confirmed student address may claim one =====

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

  if not exists (
    select 1
    from auth.users u
    where u.id = v_uid
      and u.email_confirmed_at is not null
      and public.is_student_email(u.email)
  ) then
    raise exception 'Confirm a student.cinec.edu email address before saving a registration number'
      using errcode = '42501',
            hint = 'student_eligibility';
  end if;

  if v_value = ''
     or char_length(v_value) < 4
     or char_length(v_value) > 40
     or v_value !~ '^[A-Z0-9/-]+$' then
    raise exception 'Registration number must be 4-40 characters using letters, numbers, / or -'
      using errcode = '22023';
  end if;

  update public.profiles
  set registration_no = v_value
  where id = v_uid
    and registration_no is null;

  if not found then
    if exists (select 1 from public.profiles where id = v_uid) then
      raise exception 'Registration number is already set and can only be changed by an admin'
        using errcode = '42501';
    end if;

    raise exception 'Profile not found'
      using errcode = 'P0002';
  end if;

  return v_value;
exception
  when unique_violation then
    raise exception 'This registration number is already registered'
      using errcode = '23505';
end;
$$;

revoke all on function public.set_my_registration_no(text)
  from public, anon, authenticated;

grant execute on function public.set_my_registration_no(text)
  to authenticated;

-- ===== Requests =====

create or replace function public.requests_apply_listing_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.listings%rowtype;
  v_today date := (now() at time zone 'Asia/Colombo')::date;
begin
  select * into v_listing
  from public.listings
  where id = new.listing_id;

  if not found then
    raise exception 'Listing not found'
      using errcode = 'P0002';
  end if;

  -- Never trust a client-supplied owner or type.
  new.owner_id := v_listing.seller_id;
  new.request_type := v_listing.listing_type;

  if (select auth.uid()) is null
     or new.requester_id is distinct from (select auth.uid()) then
    raise exception 'You can only create requests for yourself'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('send requests');

  if new.requester_id = v_listing.seller_id then
    raise exception 'You cannot request your own listing'
      using errcode = '42501';
  end if;

  if v_listing.status <> 'approved' then
    raise exception 'Only approved listings can receive requests'
      using errcode = '42501';
  end if;

  if new.request_type = 'rent' then
    if new.start_date is null or new.end_date is null then
      raise exception 'Rental requests need a pickup date and a return date'
        using errcode = '22023';
    end if;

    if new.end_date <= new.start_date then
      raise exception 'The return date must be after the pickup date'
        using errcode = '22023';
    end if;

    if new.start_date < v_today then
      raise exception 'The pickup date cannot be in the past'
        using errcode = '22023';
    end if;

    if new.end_date - new.start_date > 14 then
      raise exception 'Rental requests are limited to 14 days'
        using errcode = '22023';
    end if;
  elsif new.start_date is not null or new.end_date is not null then
    raise exception 'Dates are only allowed for rental requests'
      using errcode = '22023';
  end if;

  -- A request always starts pending and undecided.
  new.status := 'pending';
  new.decided_at := null;
  new.decision_note := null;

  return new;
end;
$$;

drop trigger if exists requests_apply_listing_rules_trigger on public.requests;

create trigger requests_apply_listing_rules_trigger
before insert on public.requests
for each row
execute function public.requests_apply_listing_rules();

create or replace function public.submit_request(
  p_listing_id uuid,
  p_start_date date default null,
  p_end_date date default null,
  p_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to send a request'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('send requests');

  insert into public.requests
    (listing_id, requester_id, start_date, end_date, message)
  values
    (
      p_listing_id,
      v_uid,
      p_start_date,
      p_end_date,
      nullif(btrim(coalesce(p_message, '')), '')
    )
  returning * into v_request;

  return jsonb_build_object(
    'id', v_request.id,
    'listing_id', v_request.listing_id,
    'requester_id', v_request.requester_id,
    'owner_id', v_request.owner_id,
    'request_type', v_request.request_type,
    'status', v_request.status,
    'start_date', v_request.start_date,
    'end_date', v_request.end_date,
    'message', v_request.message,
    'created_at', v_request.created_at,
    'overlap_protected', false
  );
end;
$$;

revoke all on function public.submit_request(uuid, date, date, text)
  from public, anon, authenticated;

grant execute on function public.submit_request(uuid, date, date, text)
  to authenticated;

create or replace function public.respond_to_request(
  p_request_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to respond to a request'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('answer requests');

  if p_decision is null or p_decision not in ('accepted', 'rejected') then
    raise exception 'Decision must be accepted or rejected'
      using errcode = '22023';
  end if;

  select * into v_request
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if v_request.owner_id <> v_uid then
    raise exception 'Only the listing owner can respond to this request'
      using errcode = '42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'This request has already been decided'
      using errcode = '22023';
  end if;

  update public.requests
  set status = p_decision,
      decision_note = nullif(btrim(coalesce(p_note, '')), ''),
      decided_at = now()
  where id = p_request_id
  returning * into v_request;

  return jsonb_build_object(
    'id', v_request.id,
    'listing_id', v_request.listing_id,
    'requester_id', v_request.requester_id,
    'owner_id', v_request.owner_id,
    'request_type', v_request.request_type,
    'status', v_request.status,
    'start_date', v_request.start_date,
    'end_date', v_request.end_date,
    'decision_note', v_request.decision_note,
    'decided_at', v_request.decided_at,
    'overlap_protected', false
  );
end;
$$;

revoke all on function public.respond_to_request(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.respond_to_request(uuid, text, text)
  to authenticated;

create or replace function public.cancel_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to cancel a request'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('cancel requests');

  select * into v_request
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if v_request.requester_id <> v_uid then
    raise exception 'Only the requester can cancel this request'
      using errcode = '42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'Only pending requests can be cancelled'
      using errcode = '22023';
  end if;

  update public.requests
  set status = 'cancelled',
      decided_at = now()
  where id = p_request_id
  returning * into v_request;

  return jsonb_build_object(
    'id', v_request.id,
    'listing_id', v_request.listing_id,
    'requester_id', v_request.requester_id,
    'owner_id', v_request.owner_id,
    'request_type', v_request.request_type,
    'status', v_request.status,
    'start_date', v_request.start_date,
    'end_date', v_request.end_date,
    'decided_at', v_request.decided_at,
    'overlap_protected', false
  );
end;
$$;

revoke all on function public.cancel_request(uuid)
  from public, anon, authenticated;

grant execute on function public.cancel_request(uuid)
  to authenticated;

-- ===== Read models for the frontend =====

-- The caller's own eligibility, for the onboarding screens. Returns only the
-- caller's own account state; the frontend uses it to explain what is missing.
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

  return jsonb_build_object(
    'eligible', v_eligible or v_role = 'admin',
    'student_eligible', v_eligible,
    'admin_exempt', v_role = 'admin' and not v_eligible,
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

-- Whether the seller of an approved listing has a confirmed student account.
-- This is the only seller fact the public marketplace may show, and it is
-- derived from the account state, never from a client value.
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

commit;
