-- Day 1 (02 Dec 2026) - Minura: request schema, permissions and owner decisions.
--
-- States frozen today: pending -> accepted | rejected | cancelled.
-- Completed / return flow is a Day 2 contract (docs/day1/request-contract.md).
--
-- Rules enforced here, not in the client:
--   * the owner and the request type are derived from the listing; the client
--     never sends an owner id;
--   * a user cannot request their own listing;
--   * only approved listings can receive requests;
--   * rental requests need valid dates (1-14 days, pickup not in the past,
--     Sri Lanka time); other request types must not carry dates;
--   * only the listing owner can accept or reject; only the requester can
--     cancel a pending request;
--   * a user can have at most one pending request per listing.
--
-- Table writes are not granted to anon/authenticated. Every write goes through
-- one of the three security-definer functions below; SELECT is protected by RLS
-- so a user only sees requests they sent or received.
--
-- NOT IN THIS MIGRATION: overlap protection between accepted rentals. Until
-- Day 2 adds it, responses carry "overlap_protected": false and rental
-- bookings must not be presented as confirmed.

begin;

create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null
    references public.listings(id) on delete cascade,
  requester_id uuid not null
    references public.profiles(id) on delete cascade,
  owner_id uuid not null
    references public.profiles(id) on delete cascade,
  request_type text not null
    check (request_type in ('rent', 'sell', 'exchange', 'donate')),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  start_date date,
  end_date date,
  message text
    check (message is null or char_length(message) <= 1000),
  decision_note text
    check (decision_note is null or char_length(decision_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_at timestamptz,

  constraint requests_not_self check (requester_id <> owner_id),

  constraint requests_rent_dates check (
    (
      request_type = 'rent'
      and start_date is not null
      and end_date is not null
      and end_date > start_date
    )
    or (
      request_type <> 'rent'
      and start_date is null
      and end_date is null
    )
  ),

  constraint requests_decision_fields check (
    (status = 'pending' and decided_at is null)
    or (status in ('accepted', 'rejected', 'cancelled') and decided_at is not null)
  )
);

create index if not exists requests_requester_idx
  on public.requests (requester_id, created_at desc);

create index if not exists requests_owner_idx
  on public.requests (owner_id, created_at desc);

create index if not exists requests_listing_status_idx
  on public.requests (listing_id, status);

-- One open request per requester per listing.
create unique index if not exists requests_one_pending_per_requester_idx
  on public.requests (listing_id, requester_id)
  where status = 'pending';

-- ===== updated_at =====
create or replace function public.set_request_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists requests_updated_at_trigger on public.requests;
create trigger requests_updated_at_trigger
before update on public.requests
for each row
execute function public.set_request_updated_at();

-- ===== Derive owner/type and validate on insert =====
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

-- ===== RLS =====
alter table public.requests enable row level security;

revoke all on public.requests from anon, authenticated;
grant select on public.requests to authenticated;

drop policy if exists "requests_read_own" on public.requests;
create policy "requests_read_own"
on public.requests
for select
to authenticated
using (
  requester_id = (select auth.uid())
  or owner_id = (select auth.uid())
);

-- ===== Read model for the Day 2 request screens =====
create or replace view public.request_details
with (security_invoker = true)
as
select
  r.id,
  r.listing_id,
  r.requester_id,
  r.owner_id,
  r.request_type,
  r.status,
  r.start_date,
  r.end_date,
  r.message,
  r.decision_note,
  r.created_at,
  r.updated_at,
  r.decided_at,
  l.title as listing_title,
  l.price as listing_price,
  l.price_period as listing_price_period,
  l.location as listing_location
from public.requests r
join public.listings l on l.id = r.listing_id;

grant select on public.request_details to authenticated;

-- ===== Submit =====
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

-- ===== Owner decision =====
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

-- ===== Requester cancels a pending request =====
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
    'decided_at', v_request.decided_at,
    'overlap_protected', false
  );
end;
$$;

revoke all on function public.cancel_request(uuid)
  from public, anon, authenticated;

grant execute on function public.cancel_request(uuid)
  to authenticated;

commit;
