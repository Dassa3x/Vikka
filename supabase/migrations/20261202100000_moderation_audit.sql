-- Day 1 (02 Dec 2026) - Irushi: listing moderation, audit trail and admin reads.
--
-- What this migration adds on top of 20261023090000_admin_approve_listing.sql:
--   * public.is_admin() - one role check used by policies, triggers and actions.
--   * listings.rejection_reason - shown to the seller, never to other users.
--   * listing_moderation_log - append-only audit of every approve/reject.
--   * admin_approve_listing is hardened (no self-approval, audit row, reason
--     cleared) and admin_reject_listing is added (reason is mandatory).
--   * Admin read access is limited to what the pending queue needs:
--     pending listings and the photos of pending listings. Drafts and
--     rejected listings of other users stay invisible to admins.
--   * A trigger stops a seller from rejecting their own listing or writing a
--     rejection reason.

begin;

-- ===== Role helper =====
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role = 'admin'
  );
$$;

revoke all on function public.is_admin()
  from public, anon, authenticated;

grant execute on function public.is_admin()
  to authenticated;

-- ===== Rejection reason on the listing =====
alter table public.listings
  add column if not exists rejection_reason text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.listings'::regclass
      and conname = 'listings_rejection_reason_rules'
  ) then
    alter table public.listings
      add constraint listings_rejection_reason_rules check (
        rejection_reason is null
        or (status = 'rejected' and length(btrim(rejection_reason)) > 0)
      );
  end if;
end;
$$;

comment on column public.listings.rejection_reason is
  'Reason an admin gave when rejecting the listing. Readable only by the seller and admins.';

-- ===== Audit table =====
create table if not exists public.listing_moderation_log (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null
    references public.listings(id) on delete cascade,
  actor_id uuid not null
    references public.profiles(id) on delete restrict,
  previous_status text not null
    check (previous_status in ('draft', 'pending', 'approved', 'rejected')),
  new_status text not null
    check (new_status in ('draft', 'pending', 'approved', 'rejected')),
  reason text,
  created_at timestamptz not null default now(),

  constraint listing_moderation_log_decision_rules check (
    (new_status = 'rejected' and reason is not null and length(btrim(reason)) > 0)
    or (new_status <> 'rejected' and reason is null)
  )
);

create index if not exists listing_moderation_log_listing_idx
  on public.listing_moderation_log (listing_id, created_at desc);

create index if not exists listing_moderation_log_actor_idx
  on public.listing_moderation_log (actor_id, created_at desc);

alter table public.listing_moderation_log enable row level security;

-- Append-only: no INSERT/UPDATE/DELETE policy exists, so only the
-- security-definer moderation functions can write. Admins may read.
revoke all on public.listing_moderation_log from anon, authenticated;
grant select on public.listing_moderation_log to authenticated;

drop policy if exists "moderation_log_read_admin" on public.listing_moderation_log;
create policy "moderation_log_read_admin"
on public.listing_moderation_log
for select
to authenticated
using (public.is_admin());

-- ===== Admin reads for the pending queue =====
drop policy if exists "listings_read_admin_pending" on public.listings;
create policy "listings_read_admin_pending"
on public.listings
for select
to authenticated
using (status = 'pending' and public.is_admin());

drop policy if exists "listing_images_read_admin_pending" on public.listing_images;
create policy "listing_images_read_admin_pending"
on public.listing_images
for select
to authenticated
using (
  public.is_admin()
  and exists (
    select 1
    from public.listings l
    where l.id = listing_images.listing_id
      and l.status = 'pending'
  )
);

-- ===== Guard: sellers cannot reject or write a reason =====
create or replace function public.guard_listing_moderation_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'rejected' and not public.is_admin() then
      raise exception 'Only admins can reject listings'
        using errcode = '42501';
    end if;
  elsif not public.is_admin() then
    if new.status = 'rejected' and old.status is distinct from 'rejected' then
      raise exception 'Only admins can reject listings'
        using errcode = '42501';
    end if;

    if new.rejection_reason is distinct from old.rejection_reason then
      raise exception 'Only admins can set a rejection reason'
        using errcode = '42501';
    end if;
  end if;

  -- A reason only ever exists on a rejected listing.
  if new.status <> 'rejected' then
    new.rejection_reason := null;
  end if;

  return new;
end;
$$;

drop trigger if exists listings_guard_moderation_fields on public.listings;
create trigger listings_guard_moderation_fields
before insert or update on public.listings
for each row
execute function public.guard_listing_moderation_fields();

-- ===== Approve (hardened, same signature as before) =====
create or replace function public.admin_approve_listing(p_listing_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_seller_id uuid;
  v_previous_status text;
begin
  -- Role check kept inline (as in 20261023090000) so the role table stays the
  -- single source of truth for this action.
  if v_uid is null or not exists (
    select 1
    from public.user_roles ur
    where ur.user_id = v_uid
      and ur.role = 'admin'
  ) then
    raise exception 'Only admins can approve listings'
      using errcode = '42501';
  end if;

  select seller_id, status
    into v_seller_id, v_previous_status
  from public.listings
  where id = p_listing_id
    and status = 'pending'
  for update;

  if not found then
    raise exception 'Listing not found or not pending approval';
  end if;

  if v_seller_id = v_uid then
    raise exception 'Admins cannot approve their own listing'
      using errcode = '42501';
  end if;

  -- Decision and audit row are one transaction: either both land or neither.
  update public.listings
  set status = 'approved',
      rejection_reason = null
  where id = p_listing_id;

  insert into public.listing_moderation_log
    (listing_id, actor_id, previous_status, new_status, reason)
  values
    (p_listing_id, v_uid, v_previous_status, 'approved', null);
end;
$$;

revoke all on function public.admin_approve_listing(uuid)
  from public, anon, authenticated;

grant execute on function public.admin_approve_listing(uuid)
  to authenticated;

-- ===== Reject (new, reason is mandatory) =====
create or replace function public.admin_reject_listing(
  p_listing_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_seller_id uuid;
  v_previous_status text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null or not exists (
    select 1
    from public.user_roles ur
    where ur.user_id = v_uid
      and ur.role = 'admin'
  ) then
    raise exception 'Only admins can reject listings'
      using errcode = '42501';
  end if;

  if v_reason = '' then
    raise exception 'A rejection reason is required'
      using errcode = '22023';
  end if;

  if char_length(v_reason) > 1000 then
    raise exception 'Rejection reason must be 1000 characters or fewer'
      using errcode = '22023';
  end if;

  select seller_id, status
    into v_seller_id, v_previous_status
  from public.listings
  where id = p_listing_id
    and status = 'pending'
  for update;

  if not found then
    raise exception 'Listing not found or not pending approval';
  end if;

  if v_seller_id = v_uid then
    raise exception 'Admins cannot reject their own listing'
      using errcode = '42501';
  end if;

  update public.listings
  set status = 'rejected',
      rejection_reason = v_reason
  where id = p_listing_id;

  insert into public.listing_moderation_log
    (listing_id, actor_id, previous_status, new_status, reason)
  values
    (p_listing_id, v_uid, v_previous_status, 'rejected', v_reason);
end;
$$;

revoke all on function public.admin_reject_listing(uuid, text)
  from public, anon, authenticated;

grant execute on function public.admin_reject_listing(uuid, text)
  to authenticated;

commit;
