-- Day 3 (03 Dec 2026) - transaction issues on a handed-over or completed request.
--
-- The product decision of 03 Dec 2026 (return flow): when the item was not
-- received, or there is a condition or damage problem, the owner must not be
-- forced to confirm the return. Either participant can report a private issue
-- on the request; an admin reviews it. The report is a record, not an outcome:
--
--   * it never changes the request status, never completes a rental and never
--     releases its booking;
--   * it carries no penalty, refund or automatic dispute outcome;
--   * it is not a listing report: listing_reports are about a published
--     listing and are answered with moderation actions, this table is about
--     one transaction between its two participants and is answered by an admin
--     decision that unblocks or closes the transaction step;
--   * while an issue is open on a request, the owner's return confirmation is
--     refused (migration 20261203130000), so the rental stays unresolved
--     until an admin has handled the report.
--
-- Reads: the two participants of the request and admins. The report row is its
-- own audit record (reporter, reason, description, decision, note, times),
-- mirroring listing_reports. No notification is sent when an issue is
-- reported; the participants see its state on the request and the admin queue
-- is checked by the admin. That is a deliberate limitation, recorded in the
-- handover docs.

begin;

create table if not exists public.request_issues (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.requests(id) on delete cascade,
  reporter_id uuid not null
    references public.profiles(id) on delete cascade,
  reason text not null
    check (char_length(btrim(reason)) between 3 and 1000),
  description text
    check (description is null or char_length(description) <= 2000),
  status text not null default 'open'
    check (status in ('open', 'resolved', 'dismissed')),
  reported_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
    references public.profiles(id) on delete restrict,
  resolution_note text
    check (resolution_note is null or char_length(resolution_note) <= 2000),

  constraint request_issues_resolution_fields check (
    (status = 'open' and resolved_at is null and resolved_by is null and resolution_note is null)
    or (status in ('resolved', 'dismissed') and resolved_at is not null and resolved_by is not null)
  )
);

comment on table public.request_issues is
  'A private issue report on one transaction (a handed-over or completed request). Readable by the two participants and admins. It changes no status and decides nothing by itself.';

create index if not exists request_issues_request_idx
  on public.request_issues (request_id, reported_at desc);

create index if not exists request_issues_status_idx
  on public.request_issues (status, reported_at desc);

-- One open report per reporter and request.
create unique index if not exists request_issues_one_open_per_reporter_idx
  on public.request_issues (request_id, reporter_id)
  where status = 'open';

-- ===== Row-level security =====

alter table public.request_issues enable row level security;

-- No INSERT, UPDATE or DELETE policy: only the functions below write.
revoke all on public.request_issues from anon, authenticated;
grant select on public.request_issues to authenticated;

drop policy if exists "request_issues_read_participants_or_admin" on public.request_issues;

create policy "request_issues_read_participants_or_admin"
on public.request_issues
for select
to authenticated
using (
  reporter_id = (select auth.uid())
  or public.is_admin()
  or exists (
    select 1
    from public.requests r
    where r.id = request_issues.request_id
      and (r.requester_id = (select auth.uid()) or r.owner_id = (select auth.uid()))
  )
);

-- ===== Report =====

create or replace function public.report_request_issue(
  p_request_id uuid,
  p_reason text,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_issue public.request_issues%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to report an issue'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('report a transaction issue');

  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'Describe the issue in 3 to 1000 characters'
      using errcode = '22023';
  end if;

  if v_description is not null and char_length(v_description) > 2000 then
    raise exception 'The description must be 2000 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_request
  from public.requests
  where id = p_request_id;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if v_uid <> v_request.requester_id and v_uid <> v_request.owner_id then
    raise exception 'Only the two participants can report an issue on this request'
      using errcode = '42501';
  end if;

  if v_request.status not in ('handed_over', 'completed') then
    raise exception 'An issue can only be reported on a request that is handed over or completed'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.request_issues i
    where i.request_id = v_request.id
      and i.reporter_id = v_uid
      and i.status = 'open'
  ) then
    raise exception 'You already have an open issue on this request'
      using errcode = '22023';
  end if;

  insert into public.request_issues (request_id, reporter_id, reason, description)
  values (v_request.id, v_uid, v_reason, v_description)
  returning * into v_issue;

  return jsonb_build_object(
    'id', v_issue.id,
    'request_id', v_issue.request_id,
    'status', v_issue.status,
    'reported_at', v_issue.reported_at
  );
end;
$$;

revoke all on function public.report_request_issue(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.report_request_issue(uuid, text, text)
  to authenticated;

-- ===== The caller's own issues, with the request context =====

create or replace function public.my_request_issues()
returns table (
  id uuid,
  request_id uuid,
  listing_title text,
  request_type text,
  request_status text,
  reporter_id uuid,
  reporter_role text,
  reason text,
  description text,
  status text,
  reported_at timestamptz,
  resolved_at timestamptz,
  resolution_note text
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
    raise exception 'You must be logged in to see your issue reports'
      using errcode = '42501';
  end if;

  return query
  select
    i.id,
    i.request_id,
    l.title,
    r.request_type,
    r.status,
    i.reporter_id,
    case when i.reporter_id = r.requester_id then 'requester' else 'owner' end,
    i.reason,
    i.description,
    i.status,
    i.reported_at,
    i.resolved_at,
    i.resolution_note
  from public.request_issues i
  join public.requests r on r.id = i.request_id
  join public.listings l on l.id = r.listing_id
  where (r.requester_id = v_uid or r.owner_id = v_uid)
  order by i.reported_at desc;
end;
$$;

revoke all on function public.my_request_issues()
  from public, anon, authenticated;

grant execute on function public.my_request_issues()
  to authenticated;

-- ===== Admin queue and decision =====

create or replace function public.admin_list_request_issues(p_status text default 'open')
returns table (
  id uuid,
  request_id uuid,
  listing_title text,
  request_type text,
  request_status text,
  start_date date,
  end_date date,
  reporter_id uuid,
  reporter_name text,
  reporter_role text,
  other_participant_id uuid,
  other_participant_name text,
  reason text,
  description text,
  status text,
  reported_at timestamptz,
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see transaction issues'
      using errcode = '42501';
  end if;

  if p_status is null or p_status not in ('open', 'resolved', 'dismissed', 'all') then
    raise exception 'Status must be open, resolved, dismissed or all'
      using errcode = '22023';
  end if;

  return query
  select
    i.id,
    i.request_id,
    l.title,
    r.request_type,
    r.status,
    r.start_date,
    r.end_date,
    i.reporter_id,
    pr.full_name,
    case when i.reporter_id = r.requester_id then 'requester' else 'owner' end,
    case when i.reporter_id = r.requester_id then r.owner_id else r.requester_id end,
    case when i.reporter_id = r.requester_id then po.full_name else pre.full_name end,
    i.reason,
    i.description,
    i.status,
    i.reported_at,
    i.resolved_at,
    i.resolved_by,
    i.resolution_note
  from public.request_issues i
  join public.requests r on r.id = i.request_id
  join public.listings l on l.id = r.listing_id
  left join public.profiles pr on pr.id = i.reporter_id
  left join public.profiles po on po.id = r.owner_id
  left join public.profiles pre on pre.id = r.requester_id
  where p_status = 'all' or i.status = p_status
  order by i.reported_at desc;
end;
$$;

revoke all on function public.admin_list_request_issues(text)
  from public, anon, authenticated;

grant execute on function public.admin_list_request_issues(text)
  to authenticated;

create or replace function public.admin_resolve_request_issue(
  p_issue_id uuid,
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
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_status text;
  v_issue public.request_issues%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can resolve transaction issues'
      using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('resolved', 'dismissed') then
    raise exception 'Decision must be resolved or dismissed'
      using errcode = '22023';
  end if;

  if v_note is not null and char_length(v_note) > 2000 then
    raise exception 'The resolution note must be 2000 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_issue
  from public.request_issues
  where id = p_issue_id
  for update;

  if not found then
    raise exception 'Issue not found'
      using errcode = 'P0002';
  end if;

  if v_issue.status <> 'open' then
    return jsonb_build_object(
      'id', v_issue.id,
      'status', v_issue.status,
      'resolved_at', v_issue.resolved_at,
      'resolution_note', v_issue.resolution_note
    );
  end if;

  v_status := p_decision;

  update public.request_issues
  set status = v_status,
      resolved_at = now(),
      resolved_by = v_uid,
      resolution_note = v_note
  where id = p_issue_id
  returning * into v_issue;

  -- The decision is the outcome of the review; it completes nothing by
  -- itself. The participants continue the transaction (for example the owner
  -- confirms the return) or stop it through the normal request actions.
  return jsonb_build_object(
    'id', v_issue.id,
    'status', v_issue.status,
    'resolved_at', v_issue.resolved_at,
    'resolution_note', v_issue.resolution_note
  );
end;
$$;

revoke all on function public.admin_resolve_request_issue(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.admin_resolve_request_issue(uuid, text, text)
  to authenticated;

commit;