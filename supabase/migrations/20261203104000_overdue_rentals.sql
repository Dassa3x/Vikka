-- Day 3 (03 Dec 2026) - overdue rentals.
--
-- A rental that is handed over and whose return day has passed is overdue.
-- Overdue is derived, never stored: no status changes, no scheduled job and no
-- penalty. It is computed when the request list is read, in the Colombo time
-- zone, so the answer is the same for both participants.
--
-- list_my_requests returns two more columns:
--   is_overdue   true for a handed-over rental past its return day
--   days_overdue days since the return day, null when not overdue
--
-- The function is dropped and created again because its return type changes.

begin;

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
    (r.request_type = 'rent' and r.status = 'handed_over' and r.end_date < v_today),
    case
      when r.request_type = 'rent' and r.status = 'handed_over' and r.end_date < v_today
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
