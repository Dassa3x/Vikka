-- Day 3 (03 Dec 2026) - cancellation window, handover-stops-cancellation and
-- the agreed rental return order.
--
-- Product decisions of 03 Dec 2026:
--
-- 1. OPTION A - cancellation stops immediately after the FIRST handover
--    confirmation by either participant. Before the first confirmation, an
--    accepted request can still be cancelled inside the 24-hour window. The
--    refusal below is a business rule (22023) with a clear message, never the
--    raw requests_completion_fields constraint violation it used to be, and
--    the confirmation and audit history are preserved (the row is not
--    written at all when the refusal fires).
--
-- 2. The 24-hour cancellation window starts when the OWNER ACCEPTS. Either
--    participant can cancel an accepted request only while the current server
--    time is earlier than accepted_at + 24 hours AND neither participant has
--    confirmed the handover. At exactly 24 hours cancellation is no longer
--    allowed. accepted_at is the server-side decision timestamp
--    (requests.decided_at, written by now() inside respond_to_request); the
--    browser clock is never trusted. A pending request is not affected by the
--    window: the requester may withdraw it at any time and the owner answers
--    it with accept or reject.
--
-- 3. The agreed rental return order: the customer clicks "I returned the
--    item" first (requester_return_confirmed_at); the owner confirms receipt
--    only after checking the item (owner_return_confirmed_at). The order is
--    enforced here as well as in the UI. Only after both confirmations the
--    rental is completed and its dates are released. While an issue is open
--    on the request (migration 20261203120000) the owner's confirmation is
--    refused, so the rental stays unresolved until an admin handled the
--    report. Repeated clicks are safe and write nothing, so no notification
--    is duplicated.
--
-- Consequences for the state machine: a request that reached 'handed_over'
-- or 'completed' can never be cancelled (both confirmations exist, so the
-- requests_completion_fields cancelled-branch stays satisfiable only through
-- the paths below). 'cancelled' rows keep the no-confirmation invariant that
-- the existing constraint already enforces; no constraint changes here.
--
-- list_my_requests: a rental whose customer already reported the return is
-- no longer derived as overdue. The report is one participant's statement,
-- not a verified physical fact, so the UI distinguishes "customer reported
-- the return, owner confirmation pending" from an ordinary overdue rental.
--
-- requests_notify_participants: one new notification kind, 'return_reported',
-- sent to the owner when the customer reports the return. The kind check
-- constraint is widened in place (forward-only; no old migration is edited).

begin;

-- ===== The cancellation policy is no longer "pending confirmation" =====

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
    'cancellation_policy', '24h_from_acceptance_before_handover'
  );
$$;

revoke all on function public.request_action_json(public.requests)
  from public, anon, authenticated;

-- ===== Cancellation: authorised first, then Option A, then the window =====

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
  v_deadline timestamptz;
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

  -- Authorise before EVERY return path. No caller who is not one of the two
  -- participants receives any state of this request, whatever its status.
  if v_uid <> v_request.requester_id and v_uid <> v_request.owner_id then
    raise exception 'Only the requester or the listing owner can cancel this request'
      using errcode = '42501';
  end if;

  -- A repeated click by an authorised participant returns the current state.
  -- The row is not written again, so no notification is sent twice.
  if v_request.status = 'cancelled' then
    return public.request_action_json(v_request);
  end if;

  -- Option A: the first handover confirmation by either participant stops
  -- cancellation for good. The refusal fires before any write, so the
  -- confirmation timestamps and the whole audit history are preserved.
  if v_request.owner_handover_confirmed_at is not null
     or v_request.requester_handover_confirmed_at is not null then
    raise exception 'The handover has already started, so this request can no longer be cancelled. If the item was not received or has a condition problem, report an issue on the request and an admin will review it.'
      using errcode = '22023';
  end if;

  if v_request.status = 'pending' then
    -- No window applies to a pending request: the requester may withdraw it
    -- at any time; the owner answers it with accept or reject.
    if v_uid <> v_request.requester_id then
      raise exception 'The owner can only cancel an accepted request, before the handover is confirmed. Use reject for a pending request.'
        using errcode = '22023';
    end if;
  elsif v_request.status = 'accepted' then
    -- The 24-hour window starts at acceptance (decided_at is written by the
    -- server inside respond_to_request; the browser clock is never used).
    -- At exactly 24 hours the window has ended.
    v_deadline := v_request.decided_at + interval '24 hours';

    if now() >= v_deadline then
      raise exception 'The 24-hour cancellation window ended on % (Sri Lanka time), so this request can no longer be cancelled.',
        to_char(v_deadline at time zone 'Asia/Colombo', 'Dy, DD Mon YYYY "at" HH24:MI')
        using errcode = '22023';
    end if;
  elsif v_request.status = 'rejected' then
    raise exception 'A declined request cannot be cancelled'
      using errcode = '22023';
  else
    -- handed_over or completed without a confirmation timestamp cannot
    -- exist (requests_completion_fields), but the guard keeps the rule
    -- explicit whatever the data says.
    raise exception 'A request can only be cancelled before the handover is confirmed'
      using errcode = '22023';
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

comment on function public.cancel_request(uuid, text) is
  'Cancels a request. Only the requester or the owner may call it, and the caller is authorised before any state of the request is returned. Option A: after the first handover confirmation cancellation is a business-rule refusal. An accepted request can be cancelled only inside the 24-hour window that starts at acceptance (decided_at, server time). A repeat call by an authorised participant returns the current state without side effects.';

revoke all on function public.cancel_request(uuid, text)
  from public, anon, authenticated;

grant execute on function public.cancel_request(uuid, text)
  to authenticated;

-- ===== Return: the customer reports first, the owner confirms receipt =====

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

  -- A repeated click after this participant already confirmed returns the
  -- current state and writes nothing, so no notification is duplicated.
  if v_request.status in ('handed_over', 'completed')
     and (case when v_is_owner then v_request.owner_return_confirmed_at else v_request.requester_return_confirmed_at end) is not null then
    return public.request_action_json(v_request);
  end if;

  if v_request.status <> 'handed_over' then
    raise exception 'The return can only be confirmed after the handover'
      using errcode = '22023';
  end if;

  -- The agreed order: the customer reports the return first; the owner
  -- confirms receipt only after checking the item.
  if v_is_owner and v_request.requester_return_confirmed_at is null then
    raise exception 'The customer has not reported the return yet. Check the item first, then confirm receipt; if it was not received or has a problem, report an issue instead.'
      using errcode = '22023';
  end if;

  -- An open issue keeps the rental unresolved until an admin handled it.
  if v_is_owner and exists (
    select 1
    from public.request_issues i
    where i.request_id = v_request.id
      and i.status = 'open'
  ) then
    raise exception 'An issue is open on this request. An admin must resolve it before the return can be confirmed.'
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

comment on function public.confirm_return(uuid) is
  'Confirms one side of the rental return. The customer reports the return first; the owner confirms receipt only afterwards, and only when no issue is open. The rental is completed when both have confirmed. Repeated clicks return the current state and write nothing.';

revoke all on function public.confirm_return(uuid)
  from public, anon, authenticated;

grant execute on function public.confirm_return(uuid)
  to authenticated;

-- ===== One more notification kind: the customer reported the return =====

alter table public.notifications
  drop constraint if exists notifications_kind_check;

alter table public.notifications
  add constraint notifications_kind_check
  check (kind in (
    'request_received',
    'request_accepted',
    'request_declined',
    'request_cancelled',
    'handover_confirmed',
    'exchange_completed',
    'return_reported'
  ));

-- The report is an UPDATE of requester_return_confirmed_at, not of status,
-- so the trigger must also watch the return-confirmation columns; otherwise
-- a report would never notify the owner.
drop trigger if exists requests_notify_participants on public.requests;

create trigger requests_notify_participants
after insert or update of status, owner_return_confirmed_at, requester_return_confirmed_at
on public.requests
for each row
execute function public.requests_notify_participants();

create or replace function public.requests_notify_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_label text;
begin
  select l.title into v_title
  from public.listings l
  where l.id = new.listing_id;

  v_label := coalesce(v_title, 'a listing');

  if tg_op = 'INSERT' then
    -- No name: the requester's name is shared only after acceptance.
    perform public.add_notification(
      new.owner_id,
      'request_received',
      'New request',
      'Someone sent a request for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
    return new;
  end if;

  -- The customer reported the return. The status does not change yet, so
  -- this is checked before the status comparison below. A repeated click
  -- returns before writing (confirm_return), and the timestamps only ever go
  -- from null to a value, so this fires exactly once per report.
  if new.requester_return_confirmed_at is not null
     and old.requester_return_confirmed_at is null then
    perform public.add_notification(
      new.owner_id,
      'return_reported',
      'Return reported',
      'The customer says they returned “' || v_label || '”. Check the item, then confirm receipt.',
      new.id,
      new.listing_id
    );
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'accepted' then
    perform public.add_notification(
      new.requester_id,
      'request_accepted',
      'Your request was accepted',
      'The owner accepted your request for “' || v_label || '”. Contact details are now available.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'rejected' then
    perform public.add_notification(
      new.requester_id,
      'request_declined',
      'Your request was declined',
      'The owner declined your request for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'cancelled' then
    perform public.add_notification(
      case when new.cancelled_by = new.requester_id then new.owner_id else new.requester_id end,
      'request_cancelled',
      'A request was cancelled',
      'The request for “' || v_label || '” was cancelled by the other participant.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'handed_over' then
    perform public.add_notification(
      new.requester_id,
      'handover_confirmed',
      'Handover confirmed',
      'Both sides confirmed the handover for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
    perform public.add_notification(
      new.owner_id,
      'handover_confirmed',
      'Handover confirmed',
      'Both sides confirmed the handover for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'completed' then
    perform public.add_notification(
      new.requester_id,
      'exchange_completed',
      'Exchange completed',
      '“' || v_label || '” is completed. You can now rate the other participant.',
      new.id,
      new.listing_id
    );
    perform public.add_notification(
      new.owner_id,
      'exchange_completed',
      'Exchange completed',
      '“' || v_label || '” is completed. You can now rate the other participant.',
      new.id,
      new.listing_id
    );
  end if;

  return new;
end;
$$;

revoke all on function public.requests_notify_participants()
  from public, anon, authenticated;

-- ===== Overdue no longer covers a reported return =====

drop function if exists public.list_my_requests(text);

create function public.list_my_requests(p_direction text default 'all')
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
  owner_name text,
  is_overdue boolean,
  days_overdue integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Colombo')::date;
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
    case when r.status in ('accepted', 'handed_over', 'completed') then po.full_name end,
    -- A rental whose customer already reported the return is not derived as
    -- overdue: the report is one participant's statement, not a verified
    -- physical fact. The UI shows "return reported, owner confirmation
    -- pending" instead.
    (r.request_type = 'rent' and r.status = 'handed_over' and r.end_date < v_today
      and r.requester_return_confirmed_at is null),
    case
      when r.request_type = 'rent' and r.status = 'handed_over' and r.end_date < v_today
           and r.requester_return_confirmed_at is null
        then (v_today - r.end_date)::integer
    end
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

commit;