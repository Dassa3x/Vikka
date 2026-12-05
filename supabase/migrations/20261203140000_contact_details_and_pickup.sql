-- Day 3 (03 Dec 2026) - contact details for the two participants from the
-- moment a request is sent, a contact phone on the profile and an
-- owner-provided pickup location on the listing.
--
-- Product decision of 03 Dec 2026 (contact details): the acceptance-only rule
-- is replaced. Immediately after a request is successfully submitted, the
-- owner can see that requester's contact details and the requester can see
-- that listing owner's. No guest, unrelated user or other requester can see
-- them. The details are: full name, contact number and the owner-provided
-- pickup/meeting location. The registration number is never exposed and a
-- permanent home address is neither required nor exposed.
--
-- What happens after rejection or cancellation (privacy-preserving): the
-- contact details are refused again as soon as the request is declined or
-- cancelled, with a clear message instead of the data. They are shared again
-- for the rest of the lifecycle (accepted, handed over, completed), because
-- the participants still need each other for the handover and the return.
--
-- The phone number is stored in normalised +94 form and validated for format
-- only. It is NOT independently verified, and the UI says so; the response
-- carries phone_verified = false so no surface can imply verification.
--
-- Access control:
--   * profiles.contact_phone is not covered by any client UPDATE grant (the
--     only directly updatable profile column stays full_name) and the profile
--     SELECT policy exposes only the caller's own row, so the number reaches
--     the other participant only through request_contact_details below;
--   * set_my_contact_phone is the only write path and any logged-in user may
--     use it (setting a phone number does not require student eligibility);
--   * listings.pickup_location is editable by the owner like the other
--     listing fields (table grant + owner RLS). It is deliberately NOT part
--     of request_terms_json: changing the meeting point does not invalidate
--     requests that were already sent.

begin;

-- ===== Profile: the contact phone =====

alter table public.profiles
  add column if not exists contact_phone text
  constraint profiles_contact_phone_format
  check (contact_phone is null or contact_phone ~ '^\+94[1-9][0-9]{8}$');

comment on column public.profiles.contact_phone is
  'The contact phone number, stored normalised as +94XXXXXXXXX. Format-validated on save, never independently verified, and shared only with the two participants of a request through request_contact_details.';

create or replace function public.set_my_contact_phone(p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_digits text;
  v_national text;
  v_stored text;
begin
  if v_uid is null then
    raise exception 'You must be logged in to save a contact phone number'
      using errcode = '42501';
  end if;

  v_digits := regexp_replace(btrim(coalesce(p_phone, '')), '[[:space:]\-().]', '', 'g');

  -- An empty input clears the stored number again.
  if v_digits = '' then
    update public.profiles set contact_phone = null where id = v_uid;
    if not found then
      raise exception 'Profile not found'
        using errcode = 'P0002';
    end if;
    return null;
  end if;

  -- Accept the national trunk form (0...), the bare nine-digit national
  -- form and the international forms (+94, 0094, 94); store +94 only.
  if v_digits ~ '^\+94[1-9][0-9]{8}$' then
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

  v_stored := '+94' || v_national;

  update public.profiles set contact_phone = v_stored where id = v_uid;

  if not found then
    raise exception 'Profile not found'
      using errcode = 'P0002';
  end if;

  return v_stored;
end;
$$;

comment on function public.set_my_contact_phone(text) is
  'Saves the caller''s contact phone number, normalised to +94 form, or clears it with an empty input. Format-validated, never independently verified. The only write path: clients have no UPDATE grant on the column.';

revoke all on function public.set_my_contact_phone(text)
  from public, anon, authenticated;

grant execute on function public.set_my_contact_phone(text)
  to authenticated;

-- ===== Listing: the owner-provided pickup location =====

alter table public.listings
  add column if not exists pickup_location text
  constraint listings_pickup_location_length
  check (pickup_location is null or char_length(pickup_location) <= 200);

comment on column public.listings.pickup_location is
  'Where the owner meets the other participant to hand over the item. Chosen by the owner; never a home address. Not part of the request terms: editing it does not invalidate requests that were already sent.';

-- ===== Contact details: from submission until the end, revoked on close =====

create or replace function public.request_contact_details(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_other uuid;
  v_name text;
  v_email text;
  v_phone text;
  v_pickup text;
begin
  if v_uid is null then
    raise exception 'You must be logged in to see contact details'
      using errcode = '42501';
  end if;

  select * into v_request
  from public.requests
  where id = p_request_id;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if v_uid <> v_request.requester_id and v_uid <> v_request.owner_id then
    raise exception 'Only the two participants can see the contact details of a request'
      using errcode = '42501';
  end if;

  -- Privacy-preserving close: once the request is declined or cancelled the
  -- details are refused again, with a message instead of the data.
  if v_request.status = 'cancelled' then
    raise exception 'Contact details are no longer shared because this request was cancelled'
      using errcode = '22023';
  end if;

  if v_request.status = 'rejected' then
    raise exception 'Contact details are no longer shared because this request was declined'
      using errcode = '22023';
  end if;

  -- pending, accepted, handed_over and completed all share the details: the
  -- participants need each other from the first moment a request exists, for
  -- the handover and, for a rental, for the return.

  v_other := case when v_uid = v_request.requester_id then v_request.owner_id else v_request.requester_id end;

  select p.full_name, u.email, p.contact_phone
    into v_name, v_email, v_phone
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = v_other;

  select l.pickup_location into v_pickup
  from public.listings l
  where l.id = v_request.listing_id;

  return jsonb_build_object(
    'available', true,
    'participant', case when v_uid = v_request.requester_id then 'owner' else 'requester' end,
    'full_name', coalesce(v_name, ''),
    'email', coalesce(v_email, ''),
    'phone_number', v_phone,
    -- The phone number is format-validated only; no surface may imply that
    -- it was verified.
    'phone_verified', false,
    'pickup_location', v_pickup
  );
end;
$$;

comment on function public.request_contact_details(uuid) is
  'The other participant''s full name, account email, contact phone (when saved; never verified) and the listing pickup location, for the two participants of a request from the moment it is sent. Refused for declined and cancelled requests. The registration number is never returned.';

revoke all on function public.request_contact_details(uuid)
  from public, anon, authenticated;

grant execute on function public.request_contact_details(uuid)
  to authenticated;

commit;