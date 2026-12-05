-- Day 2 (03 Dec 2026) - request lifecycle: state machine, rental overlap
-- protection, agreed terms, contact privacy, handover and return.
--
-- Builds on 20261202110000_requests.sql and 20261203091000_student_eligibility.sql.
--
-- State machine (enforced by a trigger on every UPDATE and by the functions):
--
--   pending     -> accepted | rejected | cancelled
--   accepted    -> handed_over (rent) | completed (sell, exchange, donate) | cancelled
--   handed_over -> completed
--   rejected, cancelled, completed: final
--
-- What each function adds:
--
--   submit_request        stores the listing terms as they are when the request
--                         is sent, and refuses dates that are already booked
--   respond_to_request    accepts only while the listing is published and its
--                         material terms are unchanged; stores the agreed
--                         terms, the agreed amount and the rental days; takes a
--                         transaction lock on the listing so two accepts cannot
--                         race; the exclusion constraint below is the final
--                         guard against overlapping accepted rentals
--   cancel_request        requester: pending or accepted; owner: accepted;
--                         only before the handover is confirmed
--   confirm_handover      each participant records their own confirmation;
--                         the status changes when both have confirmed
--   confirm_return        rentals only, after the handover; both confirm
--   list_my_requests      the caller's own sent and received requests
--   request_contact_details  the other participant's name and account email,
--                         only after acceptance and only for the two participants
--   listing_booked_ranges    the booked dates of a published listing (dates only)
--
-- Retries are safe: repeating a decision, a cancellation or a confirmation that
-- already happened returns the current state instead of failing.
--
-- The "24-hour" cancellation rule is NOT implemented: no source in this
-- repository or in the team plan defines what the 24 hours count from. See
-- docs/handover/requirements-and-decisions.md, section 5 (Open decisions),
-- item 1.
--
-- Upgrade path for requests that already exist when this migration runs:
--
--   pending   the terms were not recorded, so the request cannot be accepted;
--             the requester cancels it and sends a new one
--   accepted  the agreed terms were not recorded, so the handover cannot be
--             confirmed; either participant cancels it and the requester
--             sends a new one
--
-- No existing request is changed by this migration.

begin;

-- ===== btree_gist: equality on uuid inside a GiST index =====

create extension if not exists btree_gist with schema extensions;

-- ===== Columns =====

alter table public.requests
  drop constraint if exists requests_status_check;

alter table public.requests
  add constraint requests_status_check
  check (status in ('pending', 'accepted', 'rejected', 'cancelled', 'handed_over', 'completed'));

alter table public.requests
  drop constraint if exists requests_decision_fields;

alter table public.requests
  add constraint requests_decision_fields check (
    (status = 'pending' and decided_at is null)
    or (status in ('accepted', 'rejected', 'cancelled', 'handed_over', 'completed') and decided_at is not null)
  );

alter table public.requests
  add column if not exists listing_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists agreed_terms jsonb not null default '{}'::jsonb,
  add column if not exists agreed_price numeric(12,2),
  add column if not exists rental_days integer,
  add column if not exists owner_handover_confirmed_at timestamptz,
  add column if not exists requester_handover_confirmed_at timestamptz,
  add column if not exists owner_return_confirmed_at timestamptz,
  add column if not exists requester_return_confirmed_at timestamptz,
  add column if not exists handed_over_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.profiles(id) on delete restrict,
  add column if not exists cancellation_reason text
    check (cancellation_reason is null or char_length(cancellation_reason) <= 1000);

comment on column public.requests.listing_snapshot is
  'The listing terms when the request was sent. Acceptance is refused when the material terms have changed since.';

comment on column public.requests.agreed_terms is
  'The terms agreed at acceptance. They never change afterwards, even when the listing is edited.';

comment on column public.requests.agreed_price is
  'Informational amount agreed at acceptance (daily price x rental days for a rental). Vikka does not collect payments.';

-- ===== Consistency of the new columns =====

-- NOT VALID: requests accepted before this migration have no agreed terms.
-- They stay as they are; every new or updated row is checked.
alter table public.requests
  add constraint requests_agreed_fields check (
    (status in ('accepted', 'handed_over', 'completed') and agreed_terms <> '{}'::jsonb)
    -- A cancelled request keeps the terms it had; only a request that was
    -- never accepted has none.
    or (status = 'cancelled')
    or (
      status in ('pending', 'rejected')
      and agreed_terms = '{}'::jsonb
      and agreed_price is null
      and rental_days is null
    )
  ) not valid;

-- The confirmation functions write the confirmation and the status change in
-- one statement, so this check can be immediate.
alter table public.requests
  add constraint requests_completion_fields check (
    (
      status = 'accepted'
      and handed_over_at is null
      and completed_at is null
      and owner_return_confirmed_at is null
      and requester_return_confirmed_at is null
    )
    or (
      status = 'handed_over'
      and handed_over_at is not null
      and completed_at is null
      and owner_handover_confirmed_at is not null
      and requester_handover_confirmed_at is not null
      and not (owner_return_confirmed_at is not null and requester_return_confirmed_at is not null)
    )
    or (
      status = 'completed'
      and handed_over_at is not null
      and completed_at is not null
      and owner_handover_confirmed_at is not null
      and requester_handover_confirmed_at is not null
      and (
        (request_type = 'rent' and owner_return_confirmed_at is not null and requester_return_confirmed_at is not null)
        or (request_type <> 'rent' and owner_return_confirmed_at is null and requester_return_confirmed_at is null)
      )
    )
    or (
      status in ('pending', 'rejected', 'cancelled')
      and handed_over_at is null
      and completed_at is null
      and owner_handover_confirmed_at is null
      and requester_handover_confirmed_at is null
      and owner_return_confirmed_at is null
      and requester_return_confirmed_at is null
    )
  );

-- NOT VALID: requests cancelled before this migration have no cancelled_at.
alter table public.requests
  add constraint requests_cancellation_fields check (
    (status = 'cancelled' and cancelled_at is not null and cancelled_by is not null)
    or (status <> 'cancelled' and cancelled_at is null and cancelled_by is null and cancellation_reason is null)
  ) not valid;

-- ===== No overlapping accepted rentals =====

do $$
declare
  v_opclass text;
begin
  select quote_ident(n.nspname) || '.' || quote_ident(c.opcname)
    into v_opclass
  from pg_opclass c
  join pg_namespace n on n.oid = c.opcnamespace
  join pg_am am on am.oid = c.opcmethod
  where c.opcname = 'gist_uuid_ops'
    and am.amname = 'gist';

  if v_opclass is null then
    raise exception 'btree_gist is not installed: the uuid GiST operator class is missing';
  end if;

  -- The constraint cannot be added while accepted rentals already overlap.
  -- This migration never changes a request; the operator resolves them first.
  if exists (
    select 1
    from public.requests a
    join public.requests b
      on b.listing_id = a.listing_id
     and b.id > a.id
     and b.request_type = 'rent'
     and b.status in ('accepted', 'handed_over')
     and daterange(b.start_date, b.end_date, '[]') && daterange(a.start_date, a.end_date, '[]')
    where a.request_type = 'rent'
      and a.status in ('accepted', 'handed_over')
  ) then
    raise exception 'Accepted rentals with overlapping dates already exist. Resolve them (for example by cancelling the later accepted request) and apply this migration again; no request is changed by this migration.';
  end if;

  execute format(
    'alter table public.requests add constraint requests_no_overlapping_rentals '
    'exclude using gist (listing_id %s with =, daterange(start_date, end_date, ''[]'') with &&) '
    'where (request_type = ''rent'' and status in (''accepted'', ''handed_over''))',
    v_opclass
  );
end;
$$;

comment on constraint requests_no_overlapping_rentals on public.requests is
  'Two accepted or handed-over rentals of one listing can never share a day. The range includes the return day.';

-- ===== Terms helper =====

create or replace function public.request_terms_json(p_listing public.listings)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'title', p_listing.title,
    'listing_type', p_listing.listing_type,
    'price', p_listing.price,
    'price_period', p_listing.price_period,
    'location', p_listing.location,
    'guarantee_options', to_jsonb(p_listing.guarantee_options)
  );
$$;

revoke all on function public.request_terms_json(public.listings)
  from public, anon, authenticated;

-- ===== Allowed transitions, for every writer =====

create or replace function public.requests_enforce_transitions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.listing_id <> old.listing_id
     or new.requester_id <> old.requester_id
     or new.owner_id <> old.owner_id
     or new.request_type <> old.request_type
     or new.start_date is distinct from old.start_date
     or new.end_date is distinct from old.end_date
     or new.listing_snapshot <> old.listing_snapshot then
    raise exception 'The listing, the participants and the dates of a request cannot be changed'
      using errcode = '42501';
  end if;

  if new.status <> old.status and not (
    (old.status = 'pending' and new.status in ('accepted', 'rejected', 'cancelled'))
    or (old.status = 'accepted' and new.status = 'cancelled')
    or (old.status = 'accepted' and new.status = 'handed_over' and new.request_type = 'rent')
    or (old.status = 'accepted' and new.status = 'completed' and new.request_type <> 'rent')
    or (old.status = 'handed_over' and new.status = 'completed' and new.request_type = 'rent')
  ) then
    raise exception 'A request cannot move from % to %', old.status, new.status
      using errcode = '22023';
  end if;

  return new;
end;
$$;

revoke all on function public.requests_enforce_transitions()
  from public, anon, authenticated;

drop trigger if exists requests_enforce_transitions_trigger on public.requests;

create trigger requests_enforce_transitions_trigger
before update on public.requests
for each row
execute function public.requests_enforce_transitions();

-- ===== Insert rules: owner, type, snapshot, dates, booked dates =====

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

-- ===== Submit (unchanged signature) =====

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
    'overlap_protected', true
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

-- The shape every request action returns.
create or replace function public.request_action_json(p_request public.requests)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_request.id,
    'listing_id', p_request.listing_id,
    'requester_id', p_request.requester_id,
    'owner_id', p_request.owner_id,
    'request_type', p_request.request_type,
    'status', p_request.status,
    'start_date', p_request.start_date,
    'end_date', p_request.end_date,
    'decision_note', p_request.decision_note,
    'decided_at', p_request.decided_at,
    'agreed_terms', p_request.agreed_terms,
    'agreed_price', p_request.agreed_price,
    'rental_days', p_request.rental_days,
    'owner_handover_confirmed_at', p_request.owner_handover_confirmed_at,
    'requester_handover_confirmed_at', p_request.requester_handover_confirmed_at,
    'owner_return_confirmed_at', p_request.owner_return_confirmed_at,
    'requester_return_confirmed_at', p_request.requester_return_confirmed_at,
    'handed_over_at', p_request.handed_over_at,
    'completed_at', p_request.completed_at,
    'cancelled_at', p_request.cancelled_at,
    'cancelled_by', p_request.cancelled_by,
    'cancellation_reason', p_request.cancellation_reason,
    'overlap_protected', true,
    'cancellation_policy', 'pending_confirmation'
  );
$$;

revoke all on function public.request_action_json(public.requests)
  from public, anon, authenticated;

revoke all on function public.respond_to_request(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.respond_to_request(uuid, text, text)
  to authenticated;

-- ===== Cancellation =====

-- The Day 1 function took one argument. The new one takes an optional reason,
-- so a one-argument call still resolves; keeping both would be ambiguous.
drop function if exists public.cancel_request(uuid);

create or replace function public.cancel_request(
  p_request_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_uid is null then
    raise exception 'You must be logged in to cancel a request'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('cancel requests');

  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'The cancellation reason must be 1000 characters or fewer'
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

  -- A repeated click returns the current state.
  if v_request.status = 'cancelled' then
    return public.request_action_json(v_request);
  end if;

  if v_uid = v_request.requester_id then
    if v_request.status not in ('pending', 'accepted') then
      raise exception 'A request can only be cancelled before the handover is confirmed'
        using errcode = '22023';
    end if;
  elsif v_uid = v_request.owner_id then
    if v_request.status <> 'accepted' then
      raise exception 'The owner can only cancel an accepted request, before the handover is confirmed. Use reject for a pending request.'
        using errcode = '22023';
    end if;
  else
    raise exception 'Only the requester or the listing owner can cancel this request'
      using errcode = '42501';
  end if;

  update public.requests
  set status = 'cancelled',
      decided_at = case when status = 'pending' then now() else decided_at end,
      cancelled_at = now(),
      cancelled_by = v_uid,
      cancellation_reason = v_reason
  where id = p_request_id
  returning * into v_request;

  return public.request_action_json(v_request);
end;
$$;

revoke all on function public.cancel_request(uuid, text)
  from public, anon, authenticated;

grant execute on function public.cancel_request(uuid, text)
  to authenticated;

-- ===== Handover and return =====

create or replace function public.confirm_handover(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_is_owner boolean;
  v_owner_at timestamptz;
  v_requester_at timestamptz;
  v_both boolean;
begin
  if v_uid is null then
    raise exception 'You must be logged in to confirm a handover'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('confirm a handover');

  select * into v_request
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if v_uid <> v_request.owner_id and v_uid <> v_request.requester_id then
    raise exception 'Only the two participants can confirm the handover'
      using errcode = '42501';
  end if;

  if v_request.agreed_terms = '{}'::jsonb then
    raise exception 'This request was accepted before the agreed terms were recorded, so the handover cannot be confirmed. Cancel it and agree again in a new request.'
      using errcode = '22023';
  end if;

  v_is_owner := v_uid = v_request.owner_id;

  -- A repeated click after the status changed returns the current state.
  if v_request.status in ('handed_over', 'completed')
     and (case when v_is_owner then v_request.owner_handover_confirmed_at else v_request.requester_handover_confirmed_at end) is not null then
    return public.request_action_json(v_request);
  end if;

  if v_request.status <> 'accepted' then
    raise exception 'The handover can only be confirmed on an accepted request'
      using errcode = '22023';
  end if;

  v_owner_at := case
    when v_is_owner then coalesce(v_request.owner_handover_confirmed_at, now())
    else v_request.owner_handover_confirmed_at
  end;
  v_requester_at := case
    when not v_is_owner then coalesce(v_request.requester_handover_confirmed_at, now())
    else v_request.requester_handover_confirmed_at
  end;
  v_both := v_owner_at is not null and v_requester_at is not null;

  -- The confirmation and the status change it causes are one statement.
  update public.requests
  set owner_handover_confirmed_at = v_owner_at,
      requester_handover_confirmed_at = v_requester_at,
      status = case
        when not v_both then status
        when request_type = 'rent' then 'handed_over'
        else 'completed'
      end,
      handed_over_at = case when v_both then now() else handed_over_at end,
      completed_at = case when v_both and request_type <> 'rent' then now() else completed_at end
  where id = p_request_id
  returning * into v_request;

  return public.request_action_json(v_request);
end;
$$;

revoke all on function public.confirm_handover(uuid)
  from public, anon, authenticated;

grant execute on function public.confirm_handover(uuid)
  to authenticated;

create or replace function public.confirm_return(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_is_owner boolean;
  v_owner_at timestamptz;
  v_requester_at timestamptz;
  v_both boolean;
begin
  if v_uid is null then
    raise exception 'You must be logged in to confirm a return'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('confirm a return');

  select * into v_request
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if v_uid <> v_request.owner_id and v_uid <> v_request.requester_id then
    raise exception 'Only the two participants can confirm the return'
      using errcode = '42501';
  end if;

  if v_request.request_type <> 'rent' then
    raise exception 'Only a rental has a return to confirm'
      using errcode = '22023';
  end if;

  v_is_owner := v_uid = v_request.owner_id;

  if v_request.status = 'completed'
     and (case when v_is_owner then v_request.owner_return_confirmed_at else v_request.requester_return_confirmed_at end) is not null then
    return public.request_action_json(v_request);
  end if;

  if v_request.status <> 'handed_over' then
    raise exception 'The return can only be confirmed after the handover'
      using errcode = '22023';
  end if;

  v_owner_at := case
    when v_is_owner then coalesce(v_request.owner_return_confirmed_at, now())
    else v_request.owner_return_confirmed_at
  end;
  v_requester_at := case
    when not v_is_owner then coalesce(v_request.requester_return_confirmed_at, now())
    else v_request.requester_return_confirmed_at
  end;
  v_both := v_owner_at is not null and v_requester_at is not null;

  -- The confirmation and the completion are one statement.
  update public.requests
  set owner_return_confirmed_at = v_owner_at,
      requester_return_confirmed_at = v_requester_at,
      status = case when v_both then 'completed' else status end,
      completed_at = case when v_both then now() else completed_at end
  where id = p_request_id
  returning * into v_request;

  return public.request_action_json(v_request);
end;
$$;

revoke all on function public.confirm_return(uuid)
  from public, anon, authenticated;

grant execute on function public.confirm_return(uuid)
  to authenticated;

-- ===== Read model: the caller's own requests =====

create or replace function public.list_my_requests(p_direction text default 'all')
returns table (
  id uuid,
  listing_id uuid,
  requester_id uuid,
  owner_id uuid,
  listing_title text,
  listing_status text,
  listing_price numeric,
  listing_price_period text,
  listing_location text,
  request_type text,
  status text,
  start_date date,
  end_date date,
  message text,
  decision_note text,
  created_at timestamptz,
  updated_at timestamptz,
  decided_at timestamptz,
  listing_snapshot jsonb,
  agreed_terms jsonb,
  agreed_price numeric,
  rental_days integer,
  owner_handover_confirmed_at timestamptz,
  requester_handover_confirmed_at timestamptz,
  owner_return_confirmed_at timestamptz,
  requester_return_confirmed_at timestamptz,
  handed_over_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancellation_reason text,
  requester_name text,
  owner_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be logged in to see your requests'
      using errcode = '42501';
  end if;

  if p_direction is null or p_direction not in ('all', 'sent', 'received') then
    raise exception 'Direction must be all, sent or received'
      using errcode = '22023';
  end if;

  return query
  select
    r.id,
    r.listing_id,
    r.requester_id,
    r.owner_id,
    l.title,
    l.status,
    l.price,
    l.price_period,
    l.location,
    r.request_type,
    r.status,
    r.start_date,
    r.end_date,
    r.message,
    r.decision_note,
    r.created_at,
    r.updated_at,
    r.decided_at,
    r.listing_snapshot,
    r.agreed_terms,
    r.agreed_price,
    r.rental_days,
    r.owner_handover_confirmed_at,
    r.requester_handover_confirmed_at,
    r.owner_return_confirmed_at,
    r.requester_return_confirmed_at,
    r.handed_over_at,
    r.completed_at,
    r.cancelled_at,
    r.cancelled_by,
    r.cancellation_reason,
    case when r.status in ('accepted', 'handed_over', 'completed') then pr.full_name end,
    case when r.status in ('accepted', 'handed_over', 'completed') then po.full_name end
  from public.requests r
  left join public.listings l on l.id = r.listing_id
  left join public.profiles pr on pr.id = r.requester_id
  left join public.profiles po on po.id = r.owner_id
  where (r.requester_id = v_uid or r.owner_id = v_uid)
    and (
      p_direction = 'all'
      or (p_direction = 'sent' and r.requester_id = v_uid)
      or (p_direction = 'received' and r.owner_id = v_uid)
    )
  order by r.created_at desc;
end;
$$;

revoke all on function public.list_my_requests(text)
  from public, anon, authenticated;

grant execute on function public.list_my_requests(text)
  to authenticated;

-- ===== Contact details, after acceptance, for the two participants only =====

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

  if v_request.status not in ('accepted', 'handed_over', 'completed') then
    raise exception 'Contact details are shared only after a request is accepted'
      using errcode = '42501';
  end if;

  v_other := case when v_uid = v_request.requester_id then v_request.owner_id else v_request.requester_id end;

  select p.full_name, u.email
    into v_name, v_email
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = v_other;

  return jsonb_build_object(
    'available', true,
    'participant', case when v_uid = v_request.requester_id then 'owner' else 'requester' end,
    'full_name', coalesce(v_name, ''),
    'email', coalesce(v_email, '')
  );
end;
$$;

revoke all on function public.request_contact_details(uuid)
  from public, anon, authenticated;

grant execute on function public.request_contact_details(uuid)
  to authenticated;

-- ===== Booked dates of a published listing (dates only) =====

create or replace function public.listing_booked_ranges(p_listing_id uuid)
returns table (
  start_date date,
  end_date date
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.start_date, r.end_date
  from public.requests r
  join public.listings l on l.id = r.listing_id
  where r.listing_id = p_listing_id
    and l.status = 'approved'
    and r.request_type = 'rent'
    and r.status in ('accepted', 'handed_over')
  order by r.start_date;
$$;

revoke all on function public.listing_booked_ranges(uuid)
  from public;

grant execute on function public.listing_booked_ranges(uuid)
  to anon, authenticated;

commit;
