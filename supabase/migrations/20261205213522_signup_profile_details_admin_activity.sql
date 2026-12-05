-- Capture the four requested profile fields for new accounts and expose them
-- with marketplace activity through an admin-only detail RPC.
--
-- Existing profiles are not rewritten: all added columns remain nullable so
-- current members can keep using their accounts without completing a form.
-- The existing registration_no eligibility contract is intentionally left
-- unchanged; CINEC ID number is stored in its own private profile column.

begin;

alter table public.profiles
  add column if not exists birth_year integer,
  add column if not exists faculty_name text,
  add column if not exists cinec_id_number text;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_birth_year_range'
  ) then
    alter table public.profiles
      add constraint profiles_birth_year_range
      check (birth_year is null or birth_year between 1900 and 2100);
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_faculty_name_length'
  ) then
    alter table public.profiles
      add constraint profiles_faculty_name_length
      check (faculty_name is null or char_length(btrim(faculty_name)) between 1 and 120);
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_cinec_id_number_length'
  ) then
    alter table public.profiles
      add constraint profiles_cinec_id_number_length
      check (cinec_id_number is null or char_length(btrim(cinec_id_number)) between 1 and 80);
  end if;
end;
$$;

comment on column public.profiles.birth_year is
  'Birth year collected at signup; a year only, never a full date of birth. Private to the profile owner and admin tools.';
comment on column public.profiles.faculty_name is
  'Faculty name collected at signup. Private to the profile owner and admin tools.';
comment on column public.profiles.cinec_id_number is
  'CINEC ID number supplied at signup. Stored privately and not independently verified; separate from registration_no eligibility.';
comment on column public.profiles.contact_phone is
  'The contact phone number, stored normalized as +94XXXXXXXXX. Format-validated, never independently verified, and shared only with the two participants of a request through request_contact_details. Existing members update it through set_my_contact_phone; signup values are saved by the trusted profile-creation trigger.';

-- Use the same Sri Lankan-number normalization for signup and the existing
-- authenticated update RPC. Clients still have no direct column UPDATE grant.
create or replace function public.normalize_sri_lankan_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_digits text;
  v_national text;
begin
  v_digits := pg_catalog.regexp_replace(
    pg_catalog.btrim(coalesce(p_phone, '')),
    '[[:space:]().-]',
    '',
    'g'
  );

  if v_digits = '' then
    return null;
  elsif v_digits ~ '^[+]94[1-9][0-9]{8}$' then
    v_national := substring(v_digits from 4);
  elsif v_digits ~ '^0094[1-9][0-9]{8}$' then
    v_national := substring(v_digits from 5);
  elsif v_digits ~ '^94[1-9][0-9]{8}$' then
    v_national := substring(v_digits from 3);
  elsif v_digits ~ '^0[1-9][0-9]{8}$' then
    v_national := substring(v_digits from 2);
  elsif v_digits ~ '^[1-9][0-9]{8}$' then
    v_national := v_digits;
  else
    raise exception 'Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678'
      using errcode = '22023';
  end if;

  return '+94' || v_national;
end;
$$;
revoke all on function public.normalize_sri_lankan_phone(text)
  from public, anon, authenticated;

create or replace function public.set_my_contact_phone(p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_stored text;
begin
  if v_uid is null then
    raise exception 'You must be logged in to save a contact phone number'
      using errcode = '42501';
  end if;

  v_stored := public.normalize_sri_lankan_phone(p_phone);

  update public.profiles
  set contact_phone = v_stored
  where id = v_uid;

  if not found then
    raise exception 'Profile not found'
      using errcode = 'P0002';
  end if;

  return v_stored;
end;
$$;
revoke all on function public.set_my_contact_phone(text)
  from public, anon, authenticated;
grant execute on function public.set_my_contact_phone(text)
  to authenticated;
comment on function public.set_my_contact_phone(text) is
  'Saves the caller''s contact phone number, normalized to +94 form, or clears it with an empty input. Format-validated, never independently verified. Direct client UPDATE remains forbidden.';

-- Keep the signup trigger's existing name handling and buyer-role assignment,
-- while copying only the four requested profile fields from auth metadata.
create or replace function public.handle_new_vikka_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
  v_phone text;
  v_birth_year_text text;
  v_birth_year integer;
  v_faculty_name text;
  v_cinec_id_number text;
begin
  v_full_name := nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');
  if v_full_name is not null and char_length(v_full_name) > 100 then
    v_full_name := left(v_full_name, 100);
  end if;

  v_phone := public.normalize_sri_lankan_phone(new.raw_user_meta_data->>'phone_number');

  v_birth_year_text := nullif(btrim(coalesce(new.raw_user_meta_data->>'birth_year', '')), '');
  if v_birth_year_text is not null then
    if v_birth_year_text !~ '^[0-9]{4}$' then
      raise exception 'Birth year must be a four-digit year'
        using errcode = '22023';
    end if;
    v_birth_year := v_birth_year_text::integer;
    if v_birth_year < 1900 or v_birth_year > extract(year from current_date)::integer then
      raise exception 'Birth year must be between 1900 and the current year'
        using errcode = '22023';
    end if;
  end if;

  v_faculty_name := nullif(btrim(coalesce(new.raw_user_meta_data->>'faculty_name', '')), '');
  if v_faculty_name is not null and char_length(v_faculty_name) > 120 then
    raise exception 'Faculty name must be 120 characters or fewer'
      using errcode = '22023';
  end if;

  v_cinec_id_number := nullif(btrim(coalesce(new.raw_user_meta_data->>'cinec_id_number', '')), '');
  if v_cinec_id_number is not null and char_length(v_cinec_id_number) > 80 then
    raise exception 'CINEC ID number must be 80 characters or fewer'
      using errcode = '22023';
  end if;

  insert into public.profiles (
    id, full_name, contact_phone, birth_year, faculty_name, cinec_id_number
  ) values (
    new.id, v_full_name, v_phone, v_birth_year, v_faculty_name, v_cinec_id_number
  );

  insert into public.user_roles (user_id, role)
  values (new.id, 'buyer');

  return new;
end;
$$;
revoke all on function public.handle_new_vikka_user()
  from public, anon, authenticated;

-- Search stays minimal. Sensitive profile fields and transaction counterparties
-- are loaded only after an admin selects a user.
create or replace function public.admin_get_user_details(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_details jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only admins can review user profile and marketplace history'
      using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'A user id is required'
      using errcode = '22023';
  end if;

  select jsonb_build_object(
    'profile', jsonb_build_object(
      'user_id', u.id,
      'full_name', coalesce(nullif(btrim(p.full_name), ''),
                            nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
                            nullif(btrim(u.raw_user_meta_data->>'name'), ''), 'Unknown'),
      'email', coalesce(u.email::text, ''),
      'role', coalesce(ur.role, 'buyer'),
      'email_confirmed', u.email_confirmed_at is not null,
      'account_created_at', u.created_at,
      'last_sign_in_at', u.last_sign_in_at,
      'suspended', public.is_account_suspended(u.id),
      'suspension_reason', case when public.is_account_suspended(u.id) then (
        select a.reason
        from public.user_moderation_actions a
        where a.user_id = u.id and a.action = 'suspended'
        order by a.created_at desc, a.id desc
        limit 1
      ) end,
      'warning_count', (
        select count(*)
        from public.user_moderation_actions a
        where a.user_id = u.id and a.action = 'warning'
      ),
      'contact_phone', p.contact_phone,
      'birth_year', p.birth_year,
      'faculty_name', p.faculty_name,
      'cinec_id_number', p.cinec_id_number
    ),
    'listings', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'listing_type', l.listing_type,
          'status', case
            when vs.hidden_at is not null and vs.restored_at is null then 'hidden'
            else l.status
          end,
          'price', l.price,
          'price_period', l.price_period,
          'created_at', l.created_at,
          'hidden_at', case when vs.restored_at is null then vs.hidden_at end
        )
        order by l.created_at desc, l.id desc
      )
      from public.listings l
      left join public.listing_visibility_state vs on vs.listing_id = l.id
      where l.seller_id = p_user_id
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'request_type', r.request_type,
          'status', r.status,
          'direction', case when r.requester_id = p_user_id then 'sent' else 'received' end,
          'listing_title', coalesce(
            nullif(btrim(l.title), ''),
            nullif(btrim(r.listing_snapshot #>> '{terms,title}'), ''),
            'Listing unavailable'
          ),
          'counterparty_name', case when r.requester_id = p_user_id then
            coalesce(nullif(btrim(request_owner.full_name), ''),
                     nullif(btrim(owner_auth.raw_user_meta_data->>'full_name'), ''),
                     nullif(owner_auth.email::text, ''), 'Unknown')
            else coalesce(nullif(btrim(requester.full_name), ''),
                          nullif(btrim(requester_auth.raw_user_meta_data->>'full_name'), ''),
                          nullif(requester_auth.email::text, ''), 'Unknown')
          end,
          'counterparty_email', case when r.requester_id = p_user_id
            then coalesce(owner_auth.email::text, '')
            else coalesce(requester_auth.email::text, '')
          end,
          'created_at', r.created_at,
          'decided_at', r.decided_at,
          'start_date', r.start_date,
          'end_date', r.end_date,
          'handed_over_at', r.handed_over_at,
          'completed_at', r.completed_at,
          'agreed_price', r.agreed_price
        )
        order by r.created_at desc, r.id desc
      )
      from public.requests r
      left join public.listings l on l.id = r.listing_id
      left join public.profiles requester on requester.id = r.requester_id
      left join auth.users requester_auth on requester_auth.id = r.requester_id
      left join public.profiles request_owner on request_owner.id = r.owner_id
      left join auth.users owner_auth on owner_auth.id = r.owner_id
      where r.requester_id = p_user_id or r.owner_id = p_user_id
    ), '[]'::jsonb)
  )
  into v_details
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.user_roles ur on ur.user_id = u.id
  where u.id = p_user_id;

  if not found then
    raise exception 'User not found'
      using errcode = 'P0002';
  end if;

  return v_details;
end;
$$;
revoke all on function public.admin_get_user_details(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_get_user_details(uuid)
  to authenticated;
comment on function public.admin_get_user_details(uuid) is
  'Admin-only user profile and marketplace history. Includes private profile fields, user listings and request/transaction counterparties. Agreed amounts are informational; Vikka does not collect payments.';

commit;
