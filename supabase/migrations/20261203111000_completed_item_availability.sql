-- P2 fix (03 Dec 2026) - completed items can no longer be transacted again.
--
-- The bug: after a Sell, Exchange or Donate request was completed, the
-- listing stayed 'approved'. It remained in the public marketplace, another
-- buyer could send a request and the owner could accept it, and the owner
-- could reactivate, edit or (through the API) resubmit the item. The same
-- physical item was offered twice.
--
-- The rule this migration implements:
--
--   * a new terminal listing status 'transferred';
--   * when a non-rent request reaches 'completed', a trigger moves its
--     listing to 'transferred' in the same transaction (the trigger fires
--     for every writer, not only for the confirmation functions);
--   * every availability check in the schema already requires 'approved',
--     so new requests, acceptance of pending requests, the public browse
--     and the photo function all exclude transferred items without further
--     changes; the submit and accept functions name the transferred reason
--     instead of the generic unpublished one;
--   * 'transferred' has no way out: the owner rules refuse every change
--     with a clear message, the row-level security policies exclude it,
--     admins can only approve or reject 'pending' listings, and deletion
--     stays protected by the request/moderation foreign keys;
--   * a returned rental is NOT transferred: its listing stays 'approved'
--     and the item can be rented again;
--   * a cancelled or declined transaction never transfers anything;
--   * requests, agreed terms, ratings, reports, notifications and the
--     moderation audit are never changed by this migration.
--
-- Existing data: the backfill at the end moves every listing that still
-- has a completed Sell/Exchange/Donate request and is 'approved' or
-- 'deactivated' to 'transferred'. It never touches rentals, cancelled
-- requests or any request row. On a database with no completed sale yet it
-- changes nothing. An operator can preview the affected rows before
-- applying this migration with the query in docs/day1/
-- hosted-verification-checklist.md, section "Completed items".
--
-- The trigger function is security definer so the listing update runs with
-- the rights of the migration owner inside the caller's transaction; the
-- owner rules trigger still runs and only allows the system transition
-- approved|deactivated -> transferred. Client roles can never set
-- 'transferred' themselves: the row-level security update policy of
-- 20261203100000_listing_management.sql only accepts the owner-controlled
-- statuses as a new value.

begin;

-- ===== The new status =====

alter table public.listings
  drop constraint if exists listings_status_check;

alter table public.listings
  add constraint listings_status_check
  check (status in ('draft', 'pending', 'approved', 'rejected', 'deactivated', 'transferred'));

comment on column public.listings.status is
  'draft, pending, approved, rejected, deactivated or transferred. Transferred is terminal: the item was sold, exchanged or donated through a completed request and is no longer offered.';

-- The audit table can record the value without a schema change later; this
-- migration writes no audit row, because no admin decision causes it.
alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_previous_status_check;

alter table public.listing_moderation_log
  add constraint listing_moderation_log_previous_status_check
  check (previous_status in ('draft', 'pending', 'approved', 'rejected', 'deactivated', 'transferred'));

alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_new_status_check;

alter table public.listing_moderation_log
  add constraint listing_moderation_log_new_status_check
  check (new_status in ('draft', 'pending', 'approved', 'rejected', 'deactivated', 'transferred'));

-- ===== The system transition =====

-- When a non-rent request becomes completed, its listing leaves the
-- marketplace. Rentals are untouched: a returned item is reusable.
create or replace function public.requests_mark_listing_transferred()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.request_type = 'rent' then
    return null;
  end if;

  if new.status <> 'completed' then
    return null;
  end if;

  if tg_op = 'UPDATE' and old.status is not distinct from new.status then
    return null;
  end if;

  update public.listings
  set status = 'transferred'
  where id = new.listing_id
    and status in ('approved', 'deactivated');

  return null;
end;
$$;

revoke all on function public.requests_mark_listing_transferred()
  from public, anon, authenticated;

drop trigger if exists requests_mark_listing_transferred on public.requests;

create trigger requests_mark_listing_transferred
after insert or update of status on public.requests
for each row
execute function public.requests_mark_listing_transferred();

-- ===== Owner rules: transferred is terminal =====

create or replace function public.listings_enforce_owner_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_content_changed boolean;
begin
  -- Only the two client roles are restricted. Migrations, the SQL editor, the
  -- service key and other security-definer functions are not.
  if coalesce((select auth.role()), '') not in ('anon', 'authenticated') then
    return new;
  end if;

  if v_uid is null then
    raise exception 'You must be logged in to change a listing'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.seller_id <> v_uid then
      raise exception 'You can only create listings for yourself'
        using errcode = '42501';
    end if;

    if new.status not in ('draft', 'pending') then
      raise exception 'A new listing starts as a draft or as pending review'
        using errcode = '42501';
    end if;

    new.deactivated_at := null;
    return new;
  end if;

  if new.seller_id <> old.seller_id then
    raise exception 'The owner of a listing cannot be changed'
      using errcode = '42501';
  end if;

  -- A row that belongs to somebody else can only be reached through a
  -- security-definer moderation function (row-level security refuses a direct
  -- update of another user's listing).
  if new.seller_id <> v_uid then
    return new;
  end if;

  -- A transferred listing is terminal: the item left the marketplace
  -- through a completed request. Not even the owner changes it again; the
  -- row keeps its history. The system transfer itself arrives from the
  -- requests trigger with an old status of approved or deactivated, so it
  -- never meets this guard.
  if old.status = 'transferred' then
    raise exception 'This listing was transferred after a completed request and can no longer be changed'
      using errcode = '22023';
  end if;

  if new.status = 'rejected' and old.status <> 'rejected' then
    raise exception 'Only admins can reject listings'
      using errcode = '42501';
  end if;

  v_content_changed :=
    new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.category_id is distinct from old.category_id
    or new.listing_type is distinct from old.listing_type
    or new.price is distinct from old.price
    or new.price_period is distinct from old.price_period
    or new.location is distinct from old.location
    or new.condition is distinct from old.condition
    or new.guarantee_options is distinct from old.guarantee_options;

  -- An owner never publishes directly. An edit of a published listing goes
  -- back to review.
  if new.status = 'approved' then
    if old.status <> 'approved' then
      raise exception 'Only admins can approve listings'
        using errcode = '42501';
    end if;

    if v_content_changed then
      new.status := 'pending';
    end if;
  end if;

  if not (
    (old.status = 'draft' and new.status in ('draft', 'pending'))
    or (old.status = 'pending' and new.status in ('pending', 'draft'))
    or (old.status = 'rejected' and new.status in ('rejected', 'draft', 'pending'))
    or (old.status = 'approved' and new.status in ('approved', 'pending', 'deactivated'))
    or (old.status = 'deactivated' and new.status in ('deactivated', 'pending'))
    -- The system transfer of a completed sale, exchange or donation. A
    -- client can never reach it: the row-level security update policy only
    -- accepts the owner-controlled statuses as a new value.
    or (old.status in ('approved', 'deactivated') and new.status = 'transferred')
  ) then
    raise exception 'A listing cannot move from % to %', old.status, new.status
      using errcode = '42501';
  end if;

  if new.status = 'deactivated' and old.status <> 'deactivated' then
    new.deactivated_at := now();
  elsif new.status <> 'deactivated' and new.status <> 'transferred' then
    new.deactivated_at := null;
  end if;

  return new;
end;
$$;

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

  -- The terms as they are now. Acceptance compares them with the listing.
  new.listing_snapshot := jsonb_build_object(
    'terms', public.request_terms_json(v_listing),
    'description', v_listing.description,
    'condition', v_listing.condition,
    'category_id', v_listing.category_id
  );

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

  -- A completed sale, exchange or donation ends the listing. The message
  -- names the reason instead of the generic unpublished one.
  if v_listing.status = 'transferred' then
    raise exception 'This item has already been transferred through a completed request and can no longer receive requests'
      using errcode = '22023';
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

    if exists (
      select 1
      from public.requests r
      where r.listing_id = new.listing_id
        and r.request_type = 'rent'
        and r.status in ('accepted', 'handed_over')
        and daterange(r.start_date, r.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')
    ) then
      raise exception 'Those rental dates are already booked'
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
  v_listing_id uuid;
  v_request public.requests%rowtype;
  v_listing public.listings%rowtype;
  v_today date := (now() at time zone 'Asia/Colombo')::date;
  v_days integer;
  v_price numeric(12,2);
  v_agreed jsonb := '{}'::jsonb;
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

  select listing_id into v_listing_id
  from public.requests
  where id = p_request_id;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  -- One accept at a time per listing. The lock is released at commit.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('vikka.listing:' || v_listing_id::text, 0)
  );

  select * into v_request
  from public.requests
  where id = p_request_id
  for update;

  if v_request.owner_id <> v_uid then
    raise exception 'Only the listing owner can respond to this request'
      using errcode = '42501';
  end if;

  -- A repeated click on the same decision is not an error.
  if v_request.status = p_decision then
    return public.request_action_json(v_request);
  end if;

  if v_request.status <> 'pending' then
    raise exception 'This request has already been decided'
      using errcode = '22023';
  end if;

  if p_decision = 'accepted' then
    select * into v_listing
    from public.listings
    where id = v_request.listing_id;

    -- A pending request cannot bypass the terminal availability of a
    -- transferred item.
    if v_listing.status = 'transferred' then
      raise exception 'This item has already been transferred through a completed request, so its requests can no longer be accepted'
        using errcode = '22023';
    end if;

    if v_listing.status <> 'approved' then
      raise exception 'This listing is not published, so its requests cannot be accepted'
        using errcode = '22023';
    end if;

    if v_request.listing_snapshot -> 'terms' is null then
      raise exception 'This request was sent before the listing terms were recorded, so it cannot be accepted. Ask the requester to cancel it and send a new request.'
        using errcode = '22023';
    end if;

    if (v_request.listing_snapshot -> 'terms') is distinct from public.request_terms_json(v_listing) then
      raise exception 'The listing terms changed after this request was sent. Ask the requester to send a new request.'
        using errcode = '22023';
    end if;

    if v_request.request_type = 'rent' then
      if v_request.start_date < v_today then
        raise exception 'The pickup date of this request has passed. Ask the requester for new dates.'
          using errcode = '22023';
      end if;

      if exists (
        select 1
        from public.requests r
        where r.listing_id = v_request.listing_id
          and r.id <> v_request.id
          and r.request_type = 'rent'
          and r.status in ('accepted', 'handed_over')
          and daterange(r.start_date, r.end_date, '[]') && daterange(v_request.start_date, v_request.end_date, '[]')
      ) then
        raise exception 'Those rental dates are already booked'
          using errcode = '22023';
      end if;

      v_days := v_request.end_date - v_request.start_date;
      v_price := round(v_listing.price * v_days, 2);
    else
      if exists (
        select 1
        from public.requests r
        where r.listing_id = v_request.listing_id
          and r.id <> v_request.id
          and r.status in ('accepted', 'handed_over')
      ) then
        raise exception 'This listing already has an accepted request'
          using errcode = '22023';
      end if;

      v_days := null;
      v_price := v_listing.price;
    end if;

    v_agreed := public.request_terms_json(v_listing) || jsonb_build_object(
      'description', v_listing.description,
      'condition', v_listing.condition,
      'start_date', v_request.start_date,
      'end_date', v_request.end_date,
      'rental_days', v_days,
      'agreed_price', v_price,
      'accepted_at', now()
    );
  end if;

  update public.requests
  set status = p_decision,
      decision_note = nullif(btrim(coalesce(p_note, '')), ''),
      decided_at = now(),
      agreed_terms = v_agreed,
      agreed_price = case when p_decision = 'accepted' then v_price end,
      rental_days = case when p_decision = 'accepted' then v_days end
  where id = p_request_id
  returning * into v_request;

  return public.request_action_json(v_request);
exception
  when exclusion_violation then
    raise exception 'Those rental dates are already booked'
      using errcode = '22023';
end;
$$;


-- ===== Existing completed transactions =====
--
-- Idempotent. It only moves listings that still have a completed non-rent
-- request and are published or deactivated. Requests, ratings, reports and
-- audit rows are never changed here.

update public.listings as l
set status = 'transferred'
where l.status in ('approved', 'deactivated')
  and exists (
    select 1 from public.requests r
    where r.listing_id = l.id
      and r.request_type <> 'rent'
      and r.status = 'completed'
  );

commit;
