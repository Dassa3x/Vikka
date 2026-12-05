-- Admin report moderation follow-up.
--
-- Adds a corrective return-for-edits action, a separately confirmed permanent
-- deletion path, report evidence reads and seller notifications. Permanent
-- deletion preserves report and moderation rows using the original listing id
-- plus a small deletion audit snapshot. Listings with request or rating
-- history remain undeletable; those records depend on the listing row.

begin;

-- ===== Deletion audit / tombstone =====
-- This table intentionally has no FK to listings: the listing row is removed,
-- while its report and moderation history keep the immutable UUID reference.
create table if not exists public.listing_deletion_log (
  listing_id uuid primary key,
  seller_id uuid not null,
  listing_title text not null,
  seller_name text not null,
  deletion_reason text not null
    check (char_length(btrim(deletion_reason)) between 1 and 1000),
  actor_id uuid not null
    references public.profiles(id) on delete restrict,
  deleted_at timestamptz not null default now(),
  photo_storage_paths text[] not null default '{}',
  storage_cleanup_completed_at timestamptz
);

comment on table public.listing_deletion_log is
  'Admin-only tombstone for permanently deleted listings. Preserves the listing UUID, title, seller identity, reason and photo-cleanup retry paths without retaining the listing content.';

alter table public.listing_deletion_log enable row level security;
revoke all on public.listing_deletion_log from anon, authenticated;
grant select on public.listing_deletion_log to authenticated;
create policy listing_deletion_log_read_admin
on public.listing_deletion_log
for select
to authenticated
using (public.is_admin());

-- A listing delete keeps notifications as history instead of cascading them.
alter table public.notifications
  drop constraint if exists notifications_listing_id_fkey;
alter table public.notifications
  add constraint notifications_listing_id_fkey
  foreign key (listing_id) references public.listings(id) on delete set null;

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
    'return_reported',
    'listing_approved',
    'listing_rejected',
    'listing_submitted',
    'listing_removed'
  ));

comment on constraint notifications_kind_check on public.notifications is
  'Supported in-app notifications for request changes and listing submission/review/removal.';

-- Report and moderation history keep the old UUID as an historical reference,
-- not as a live FK that would prevent a confirmed permanent delete.
alter table public.listing_reports
  drop constraint if exists listing_reports_listing_id_fkey;

alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_listing_id_fkey;

-- Preserve the existing protection against deleting listings that have
-- transactional or rating history. Report and moderation history are instead
-- retained by UUID and connected to the deletion tombstone.
create or replace function public.listings_prevent_history_loss()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.requests r where r.listing_id = old.id) then
    raise exception 'A listing with requests cannot be permanently deleted. Hide it from the marketplace instead.'
      using errcode = '23503';
  end if;

  if exists (select 1 from public.ratings a where a.listing_id = old.id) then
    raise exception 'A listing with ratings cannot be permanently deleted. Hide it from the marketplace instead.'
      using errcode = '23503';
  end if;

  -- Report and moderation FKs no longer point to the listing row, so the
  -- append-only tombstone is the proof that an admin authorized this delete.
  -- A seller cannot spoof it because authenticated users have no write grant
  -- on listing_deletion_log.
  if (
    exists (select 1 from public.listing_reports p where p.listing_id = old.id)
    or exists (select 1 from public.listing_moderation_log m where m.listing_id = old.id)
  ) and not exists (
    select 1
    from public.listing_deletion_log d
    where d.listing_id = old.id
      and d.actor_id = (select auth.uid())
  ) then
    raise exception 'A listing with report or moderation history can only be permanently deleted through the audited admin action.'
      using errcode = '23503';
  end if;

  return old;
end;
$$;

-- Sellers cannot bypass moderation-history preservation through direct DELETE.
-- Admins also cannot directly delete rows; their only path is the reasoned,
-- audited RPC below.
drop policy if exists "listings_delete_own" on public.listings;
create policy "listings_delete_own"
on public.listings
for delete
to authenticated
using (
  seller_id = (select auth.uid())
  and not public.is_admin()
  and status in ('draft', 'pending', 'rejected', 'deactivated')
  and not exists (select 1 from public.requests r where r.listing_id = listings.id)
  and not exists (select 1 from public.ratings a where a.listing_id = listings.id)
  and not exists (select 1 from public.listing_reports p where p.listing_id = listings.id)
  and not exists (select 1 from public.listing_moderation_log m where m.listing_id = listings.id)
);

-- Storage cleanup after deletion is limited to object paths recorded by the
-- admin deletion RPC. A normal admin cannot delete arbitrary seller objects.
create policy listing_storage_delete_admin_deleted
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'listing-review'
  and public.is_admin()
  and exists (
    select 1
    from public.listing_deletion_log d
    where name = any(d.photo_storage_paths)
      and d.storage_cleanup_completed_at is null
  )
);

-- ===== Notify sellers when an approved listing is returned for changes =====
create or replace function public.notify_listing_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
       old.status = 'pending' and new.status in ('approved', 'rejected')
     ) or (
       old.status = 'approved' and new.status = 'rejected'
     ) then
    if new.status is distinct from old.status then
      perform public.add_notification(
        new.seller_id,
        'listing_' || new.status,
        case when new.status = 'approved' then 'Listing approved' else 'Listing changes requested' end,
        case when new.status = 'approved'
          then new.title || ' is now published.'
          else new.title || ': ' || coalesce(new.rejection_reason, 'Check My Listings for feedback.')
        end,
        null,
        new.id
      );
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.notify_listing_decision()
  from public, anon, authenticated;

-- ===== Corrective action from an open report =====
create or replace function public.admin_return_reported_listing_for_edits(
  p_report_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_report public.listing_reports%rowtype;
  v_listing public.listings%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_admin() then
    raise exception 'Only admins can request listing corrections'
      using errcode = '42501';
  end if;

  if v_reason = '' then
    raise exception 'A correction reason is required'
      using errcode = '22023';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'The correction reason must be 1000 characters or fewer'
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
  if v_report.status <> 'open' then
    raise exception 'Only an open report can trigger a correction request'
      using errcode = '22023';
  end if;

  select * into v_listing
  from public.listings
  where id = v_report.listing_id
  for update;
  if not found then
    raise exception 'The reported listing was permanently deleted'
      using errcode = 'P0002';
  end if;

  if v_listing.seller_id = v_uid then
    raise exception 'Admins cannot moderate their own listing'
      using errcode = '42501';
  end if;

  -- A retry after a lost response must not duplicate audit rows or notices.
  if v_listing.status = 'rejected' then
    return jsonb_build_object(
      'report_id', v_report.id,
      'listing_id', v_listing.id,
      'listing_status', v_listing.status,
      'rejection_reason', v_listing.rejection_reason
    );
  end if;

  if v_listing.status <> 'approved' then
    raise exception 'This listing is already out of public view'
      using errcode = '22023';
  end if;

  update public.listings
  set status = 'rejected',
      rejection_reason = v_reason
  where id = v_listing.id;

  insert into public.listing_moderation_log
    (listing_id, actor_id, previous_status, new_status, reason)
  values
    (v_listing.id, v_uid, 'approved', 'rejected', v_reason);

  return jsonb_build_object(
    'report_id', v_report.id,
    'listing_id', v_listing.id,
    'listing_status', 'rejected',
    'rejection_reason', v_reason
  );
end;
$$;

revoke all on function public.admin_return_reported_listing_for_edits(uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_return_reported_listing_for_edits(uuid, text)
  to authenticated;

-- ===== Report evidence =====
create or replace function public.admin_get_listing_report_details(p_report_id uuid)
returns table (
  listing_id uuid,
  listing_title text,
  listing_status text,
  seller_id uuid,
  seller_name text,
  listing_description text,
  listing_type text,
  listing_price numeric,
  listing_price_period text,
  listing_location text,
  listing_condition text,
  category_name text,
  listing_created_at timestamptz,
  photo_count integer,
  listing_deleted boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can review listing report evidence'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.listing_reports r where r.id = p_report_id) then
    raise exception 'Report not found'
      using errcode = 'P0002';
  end if;

  return query
  select
    r.listing_id,
    coalesce(l.title, d.listing_title, 'Deleted listing'),
    coalesce(l.status, case when d.listing_id is not null then 'deleted' end, 'unknown'),
    coalesce(l.seller_id, d.seller_id),
    coalesce(
      nullif(btrim(ps.full_name), ''),
      nullif(btrim(us.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(us.raw_user_meta_data->>'name'), ''),
      nullif(btrim(us.raw_user_meta_data->>'preferred_username'), ''),
      nullif(btrim(us.email), ''),
      d.seller_name,
      'Unknown'
    ),
    l.description,
    l.listing_type,
    l.price,
    l.price_period,
    l.location,
    l.condition,
    c.name,
    l.created_at,
    coalesce((select count(*)::integer from public.listing_images i where i.listing_id = r.listing_id), 0),
    d.listing_id is not null
  from public.listing_reports r
  left join public.listings l on l.id = r.listing_id
  left join public.listing_deletion_log d on d.listing_id = r.listing_id
  left join public.profiles ps on ps.id = coalesce(l.seller_id, d.seller_id)
  left join auth.users us on us.id = coalesce(l.seller_id, d.seller_id)
  left join public.categories c on c.id = l.category_id
  where r.id = p_report_id;
end;
$$;

revoke all on function public.admin_get_listing_report_details(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_get_listing_report_details(uuid)
  to authenticated;

-- Replace the queue function so it can display deleted-listing snapshots and
-- safely fall back to Auth metadata/email when profiles.full_name is empty.
drop function if exists public.admin_list_listing_reports(text);
create function public.admin_list_listing_reports(p_status text default 'open')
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
  resolution_note text,
  listing_deleted boolean,
  deletion_reason text,
  storage_cleanup_complete boolean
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
    coalesce(l.title, d.listing_title, 'Deleted listing'),
    coalesce(l.status, case when d.listing_id is not null then 'deleted' end, 'unknown'),
    coalesce(l.seller_id, d.seller_id),
    coalesce(
      nullif(btrim(ps.full_name), ''),
      nullif(btrim(us.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(us.raw_user_meta_data->>'name'), ''),
      nullif(btrim(us.raw_user_meta_data->>'preferred_username'), ''),
      nullif(btrim(us.email), ''),
      d.seller_name,
      'Unknown'
    ),
    r.reporter_id,
    coalesce(
      nullif(btrim(pr.full_name), ''),
      nullif(btrim(ur.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(ur.raw_user_meta_data->>'name'), ''),
      nullif(btrim(ur.raw_user_meta_data->>'preferred_username'), ''),
      nullif(btrim(ur.email), ''),
      'Unknown'
    ),
    r.reason,
    r.details,
    r.status,
    r.created_at,
    r.resolved_at,
    r.resolved_by,
    r.resolution_note,
    d.listing_id is not null,
    d.deletion_reason,
    coalesce(d.storage_cleanup_completed_at is not null, false)
  from public.listing_reports r
  left join public.listings l on l.id = r.listing_id
  left join public.listing_deletion_log d on d.listing_id = r.listing_id
  left join public.profiles ps on ps.id = coalesce(l.seller_id, d.seller_id)
  left join auth.users us on us.id = coalesce(l.seller_id, d.seller_id)
  left join public.profiles pr on pr.id = r.reporter_id
  left join auth.users ur on ur.id = r.reporter_id
  where p_status = 'all' or r.status = p_status
  order by r.created_at desc;
end;
$$;

revoke all on function public.admin_list_listing_reports(text)
  from public, anon, authenticated;
grant execute on function public.admin_list_listing_reports(text)
  to authenticated;

-- ===== Permanent deletion =====
create or replace function public.admin_delete_reported_listing(
  p_report_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_report public.listing_reports%rowtype;
  v_listing public.listings%rowtype;
  v_deletion public.listing_deletion_log%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_seller_name text;
  v_photo_paths text[];
begin
  if not public.is_admin() then
    raise exception 'Only admins can permanently delete listings'
      using errcode = '42501';
  end if;

  select * into v_report
  from public.listing_reports
  where id = p_report_id
  for update;
  if not found then
    raise exception 'Report not found'
      using errcode = 'P0002';
  end if;

  -- An idempotent retry returns the pending cleanup paths without creating a
  -- second audit entry or notification.
  select * into v_deletion
  from public.listing_deletion_log
  where listing_id = v_report.listing_id
  for update;
  if found then
    return jsonb_build_object(
      'listing_id', v_deletion.listing_id,
      'deleted', true,
      'photo_storage_paths', case
        when v_deletion.storage_cleanup_completed_at is null then to_jsonb(v_deletion.photo_storage_paths)
        else '[]'::jsonb
      end,
      'storage_cleanup_complete', v_deletion.storage_cleanup_completed_at is not null
    );
  end if;

  if v_reason = '' then
    raise exception 'A permanent-deletion reason is required'
      using errcode = '22023';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'The deletion reason must be 1000 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_listing
  from public.listings
  where id = v_report.listing_id
  for update;
  if not found then
    raise exception 'The reported listing could not be found'
      using errcode = 'P0002';
  end if;
  if v_listing.seller_id = v_uid then
    raise exception 'Admins cannot delete their own listing'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.requests r where r.listing_id = v_listing.id) then
    raise exception 'This listing has request history and cannot be permanently deleted. Use the corrective action to hide it instead.'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.ratings a where a.listing_id = v_listing.id) then
    raise exception 'This listing has ratings and cannot be permanently deleted. Use the corrective action to hide it instead.'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(i.storage_path order by i.sort_order), '{}')
  into v_photo_paths
  from public.listing_images i
  where i.listing_id = v_listing.id;

  select coalesce(
    nullif(btrim(p.full_name), ''),
    nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
    nullif(btrim(u.raw_user_meta_data->>'name'), ''),
    nullif(btrim(u.email), ''),
    'Unknown'
  )
  into v_seller_name
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.id = v_listing.seller_id;
  v_seller_name := coalesce(v_seller_name, 'Unknown');

  insert into public.listing_deletion_log (
    listing_id, seller_id, listing_title, seller_name, deletion_reason,
    actor_id, photo_storage_paths, storage_cleanup_completed_at
  ) values (
    v_listing.id, v_listing.seller_id, v_listing.title, v_seller_name, v_reason,
    v_uid, v_photo_paths,
    case when cardinality(v_photo_paths) = 0 then now() else null end
  ) returning * into v_deletion;

  perform public.add_notification(
    v_listing.seller_id,
    'listing_removed',
    'Listing permanently removed',
    v_listing.title || ' was permanently removed. Reason: ' || v_reason,
    null,
    v_listing.id
  );

  delete from public.listings where id = v_listing.id;

  return jsonb_build_object(
    'listing_id', v_deletion.listing_id,
    'deleted', true,
    'photo_storage_paths', to_jsonb(v_deletion.photo_storage_paths),
    'storage_cleanup_complete', v_deletion.storage_cleanup_completed_at is not null
  );
end;
$$;

revoke all on function public.admin_delete_reported_listing(uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_delete_reported_listing(uuid, text)
  to authenticated;

create or replace function public.admin_complete_listing_deletion_cleanup(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can record listing photo cleanup'
      using errcode = '42501';
  end if;

  update public.listing_deletion_log
  set storage_cleanup_completed_at = coalesce(storage_cleanup_completed_at, now())
  where listing_id = p_listing_id;

  if not found then
    raise exception 'Deletion record not found'
      using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.admin_complete_listing_deletion_cleanup(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_complete_listing_deletion_cleanup(uuid)
  to authenticated;

-- A dedicated read for retrying photo cleanup after the listing is already
-- gone. This keeps the retry separate from the reasoned delete RPC while only
-- returning the tombstoned Storage paths to an admin.
create or replace function public.admin_get_listing_deletion_cleanup(p_report_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_listing_id uuid;
  v_deletion public.listing_deletion_log%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can retry listing photo cleanup'
      using errcode = '42501';
  end if;

  select r.listing_id into v_listing_id
  from public.listing_reports r
  where r.id = p_report_id;
  if not found then
    raise exception 'Report not found'
      using errcode = 'P0002';
  end if;

  select * into v_deletion
  from public.listing_deletion_log d
  where d.listing_id = v_listing_id;
  if not found then
    raise exception 'The reported listing has no permanent-deletion cleanup record'
      using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'listing_id', v_deletion.listing_id,
    'photo_storage_paths', case
      when v_deletion.storage_cleanup_completed_at is null then to_jsonb(v_deletion.photo_storage_paths)
      else '[]'::jsonb
    end,
    'storage_cleanup_complete', v_deletion.storage_cleanup_completed_at is not null
  );
end;
$$;

revoke all on function public.admin_get_listing_deletion_cleanup(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_get_listing_deletion_cleanup(uuid)
  to authenticated;

commit;
