-- Day 3 (03 Dec 2026) - listing reports.
--
-- A signed-in student reports a published listing; an admin resolves or
-- dismisses the report with a note. Reports are never shown to the seller of
-- the listing, and the reporter never learns who else reported it.
--
--   submit_listing_report        one open report per reporter and listing
--   admin_list_listing_reports   the admin queue, filtered by status
--   admin_resolve_listing_report resolved or dismissed, with who and when
--
-- The report row itself is the audit record: it keeps the reason, the
-- description, the decision, the admin who decided and the time.
--
-- A listing with reports cannot be deleted; it can be deactivated.

begin;

-- ===== Table =====

create table if not exists public.listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null
    references public.listings(id) on delete restrict,
  reporter_id uuid not null
    references public.profiles(id) on delete cascade,
  reason text not null
    check (reason in ('misleading', 'prohibited', 'duplicate', 'other')),
  details text
    check (details is null or char_length(details) <= 1000),
  status text not null default 'open'
    check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
    references public.profiles(id) on delete restrict,
  resolution_note text
    check (resolution_note is null or char_length(resolution_note) <= 1000),

  constraint listing_reports_resolution_fields check (
    (status = 'open' and resolved_at is null and resolved_by is null and resolution_note is null)
    or (status in ('resolved', 'dismissed') and resolved_at is not null and resolved_by is not null)
  )
);

comment on table public.listing_reports is
  'Reports about published listings. Readable by the reporter and by admins; never by the seller of the listing.';

create index if not exists listing_reports_listing_idx
  on public.listing_reports (listing_id, created_at desc);

create index if not exists listing_reports_status_idx
  on public.listing_reports (status, created_at desc);

-- One open report per reporter and listing.
create unique index if not exists listing_reports_one_open_per_reporter_idx
  on public.listing_reports (listing_id, reporter_id)
  where status = 'open';

-- ===== Row-level security =====

alter table public.listing_reports enable row level security;

-- No INSERT, UPDATE or DELETE policy: only the functions below write.
revoke all on public.listing_reports from anon, authenticated;
grant select on public.listing_reports to authenticated;

drop policy if exists "listing_reports_read_own_or_admin" on public.listing_reports;

create policy "listing_reports_read_own_or_admin"
on public.listing_reports
for select
to authenticated
using (reporter_id = (select auth.uid()) or public.is_admin());

-- ===== Deleting a listing with reports is refused =====

create or replace function public.listings_prevent_history_loss()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.requests r where r.listing_id = old.id) then
    raise exception 'A listing with requests cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  if exists (select 1 from public.listing_moderation_log m where m.listing_id = old.id) then
    raise exception 'A listing with moderation history cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  if exists (select 1 from public.listing_reports p where p.listing_id = old.id) then
    raise exception 'A listing with reports cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  return old;
end;
$$;

-- ===== Submit =====

create or replace function public.submit_listing_report(
  p_listing_id uuid,
  p_reason text,
  p_details text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_report public.listing_reports%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to report a listing'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('report a listing');

  if p_reason is null or p_reason not in ('misleading', 'prohibited', 'duplicate', 'other') then
    raise exception 'Choose a reason for the report'
      using errcode = '22023';
  end if;

  if v_details is not null and char_length(v_details) > 1000 then
    raise exception 'The description must be 1000 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_listing
  from public.listings
  where id = p_listing_id;

  if not found then
    raise exception 'Listing not found'
      using errcode = 'P0002';
  end if;

  if v_listing.seller_id = v_uid then
    raise exception 'You cannot report your own listing'
      using errcode = '42501';
  end if;

  if v_listing.status <> 'approved' then
    raise exception 'Only published listings can be reported'
      using errcode = '22023';
  end if;

  insert into public.listing_reports (listing_id, reporter_id, reason, details)
  values (p_listing_id, v_uid, p_reason, v_details)
  returning * into v_report;

  return jsonb_build_object(
    'id', v_report.id,
    'listing_id', v_report.listing_id,
    'status', v_report.status,
    'created_at', v_report.created_at
  );
exception
  when unique_violation then
    raise exception 'You already have an open report for this listing'
      using errcode = '23505';
end;
$$;

revoke all on function public.submit_listing_report(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.submit_listing_report(uuid, text, text)
  to authenticated;

-- ===== Admin queue =====

create or replace function public.admin_list_listing_reports(p_status text default 'open')
returns table (
  id uuid,
  listing_id uuid,
  listing_title text,
  listing_status text,
  seller_id uuid,
  seller_name text,
  reporter_id uuid,
  reporter_name text,
  reason text,
  details text,
  status text,
  created_at timestamptz,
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
    raise exception 'Only admins can see listing reports'
      using errcode = '42501';
  end if;

  if p_status is null or p_status not in ('open', 'resolved', 'dismissed', 'all') then
    raise exception 'Status must be open, resolved, dismissed or all'
      using errcode = '22023';
  end if;

  return query
  select
    r.id,
    r.listing_id,
    l.title,
    l.status,
    l.seller_id,
    ps.full_name,
    r.reporter_id,
    pr.full_name,
    r.reason,
    r.details,
    r.status,
    r.created_at,
    r.resolved_at,
    r.resolved_by,
    r.resolution_note
  from public.listing_reports r
  join public.listings l on l.id = r.listing_id
  left join public.profiles ps on ps.id = l.seller_id
  left join public.profiles pr on pr.id = r.reporter_id
  where p_status = 'all' or r.status = p_status
  order by r.created_at desc;
end;
$$;

revoke all on function public.admin_list_listing_reports(text)
  from public, anon, authenticated;

grant execute on function public.admin_list_listing_reports(text)
  to authenticated;

-- ===== Admin decision =====

create or replace function public.admin_resolve_listing_report(
  p_report_id uuid,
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
  v_report public.listing_reports%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only admins can close listing reports'
      using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('resolved', 'dismissed') then
    raise exception 'Decision must be resolved or dismissed'
      using errcode = '22023';
  end if;

  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'The note must be 1000 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_report
  from public.listing_reports
  where id = p_report_id
  for update;

  if not found then
    raise exception 'Report not found'
      using errcode = 'P0002';
  end if;

  -- A repeated click on the same decision returns the current state.
  if v_report.status = p_decision then
    return jsonb_build_object(
      'id', v_report.id,
      'status', v_report.status,
      'resolved_at', v_report.resolved_at,
      'resolved_by', v_report.resolved_by
    );
  end if;

  if v_report.status <> 'open' then
    raise exception 'This report has already been closed'
      using errcode = '22023';
  end if;

  update public.listing_reports
  set status = p_decision,
      resolved_at = now(),
      resolved_by = v_uid,
      resolution_note = v_note,
      updated_at = now()
  where id = p_report_id
  returning * into v_report;

  return jsonb_build_object(
    'id', v_report.id,
    'status', v_report.status,
    'resolved_at', v_report.resolved_at,
    'resolved_by', v_report.resolved_by
  );
end;
$$;

revoke all on function public.admin_resolve_listing_report(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.admin_resolve_listing_report(uuid, text, text)
  to authenticated;

commit;
