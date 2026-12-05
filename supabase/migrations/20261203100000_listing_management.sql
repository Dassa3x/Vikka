-- Day 2 (03 Dec 2026) - listing management: edit, resubmit, deactivate and
-- delete protection.
--
-- What this migration adds on top of 20261020111000_listings_rls.sql and
-- 20261202100000_moderation_audit.sql:
--
--   * a new listing status 'deactivated'. A deactivated listing is hidden
--     from the public marketplace and cannot receive new requests; the owner
--     still sees it, and every request on it keeps its history.
--   * owners may update their own listing in every status. The allowed status
--     changes are enforced by a trigger, not by the client:
--       draft       -> draft | pending
--       pending     -> pending | draft
--       rejected    -> rejected | draft | pending      (correct and resubmit)
--       approved    -> pending | deactivated          (an edit returns to review)
--       deactivated -> deactivated | pending          (reactivate for review)
--     Owners can never set 'approved' or 'rejected'.
--   * an edit of an approved listing always returns it to 'pending', so a
--     published listing is never changed without a new review.
--   * a listing that has any request or any moderation history can no longer
--     be deleted. The foreign keys are changed from ON DELETE CASCADE to
--     ON DELETE RESTRICT so that this holds for every writer, including the
--     service role.
--   * owners may change photos on a deactivated listing too.
--
-- Nothing here changes an existing row.

begin;

-- ===== Status and timestamp =====

alter table public.listings
  drop constraint if exists listings_status_check;

alter table public.listings
  add constraint listings_status_check
  check (status in ('draft', 'pending', 'approved', 'rejected', 'deactivated'));

alter table public.listings
  add column if not exists deactivated_at timestamptz;

comment on column public.listings.deactivated_at is
  'Set by the database when the owner deactivates the listing; cleared when it leaves that status.';

-- The audit table stores the previous and the new status of a moderation
-- decision. The value set is widened so a future owner-side log entry cannot
-- be refused; no row is changed.
alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_previous_status_check;

alter table public.listing_moderation_log
  add constraint listing_moderation_log_previous_status_check
  check (previous_status in ('draft', 'pending', 'approved', 'rejected', 'deactivated'));

alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_new_status_check;

alter table public.listing_moderation_log
  add constraint listing_moderation_log_new_status_check
  check (new_status in ('draft', 'pending', 'approved', 'rejected', 'deactivated'));

-- ===== Owner transitions =====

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
  ) then
    raise exception 'A listing cannot move from % to %', old.status, new.status
      using errcode = '42501';
  end if;

  if new.status = 'deactivated' and old.status <> 'deactivated' then
    new.deactivated_at := now();
  elsif new.status <> 'deactivated' then
    new.deactivated_at := null;
  end if;

  return new;
end;
$$;

revoke all on function public.listings_enforce_owner_rules()
  from public, anon, authenticated;

drop trigger if exists listings_enforce_owner_rules on public.listings;

create trigger listings_enforce_owner_rules
before insert or update on public.listings
for each row
execute function public.listings_enforce_owner_rules();

-- ===== Delete protection =====

alter table public.requests
  drop constraint if exists requests_listing_id_fkey;

alter table public.requests
  add constraint requests_listing_id_fkey
  foreign key (listing_id) references public.listings(id) on delete restrict;

alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_listing_id_fkey;

alter table public.listing_moderation_log
  add constraint listing_moderation_log_listing_id_fkey
  foreign key (listing_id) references public.listings(id) on delete restrict;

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

  return old;
end;
$$;

revoke all on function public.listings_prevent_history_loss()
  from public, anon, authenticated;

drop trigger if exists listings_prevent_history_loss on public.listings;

create trigger listings_prevent_history_loss
before delete on public.listings
for each row
execute function public.listings_prevent_history_loss();

-- ===== Row-level security =====

-- The owner may update an own listing in every status; the trigger above
-- decides which status changes are allowed. The new row can never be
-- 'approved'.
drop policy if exists "listings_update_own" on public.listings;

create policy "listings_update_own"
on public.listings
for update
to authenticated
using (seller_id = (select auth.uid()))
with check (
  seller_id = (select auth.uid())
  and status in ('draft', 'pending', 'rejected', 'deactivated')
);

drop policy if exists "listings_delete_own" on public.listings;

create policy "listings_delete_own"
on public.listings
for delete
to authenticated
using (
  seller_id = (select auth.uid())
  and status in ('draft', 'pending', 'rejected', 'deactivated')
);

-- Photos: the owner may add and remove photos on a deactivated listing too.
drop policy if exists listing_images_insert_own on public.listing_images;

create policy listing_images_insert_own
on public.listing_images
for insert
to authenticated
with check (
  exists (
    select 1
    from public.listings l
    where l.id = listing_images.listing_id
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated')
  )
);

drop policy if exists listing_images_delete_own on public.listing_images;

create policy listing_images_delete_own
on public.listing_images
for delete
to authenticated
using (
  exists (
    select 1
    from public.listings l
    where l.id = listing_images.listing_id
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated')
  )
);

-- Storage: same statuses as 20261203093000_storage_policy_folder_depth.sql
-- plus 'deactivated'. Hosted storage.foldername(name) returns the folders
-- without the file name, so a key has two folders.
drop policy if exists listing_storage_insert_own on storage.objects;

create policy listing_storage_insert_own
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 2
  and storage.filename(name) not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1
    from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated')
  )
);

drop policy if exists listing_storage_delete_own on storage.objects;

create policy listing_storage_delete_own
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 2
  and storage.filename(name) not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1
    from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated')
  )
);

commit;
