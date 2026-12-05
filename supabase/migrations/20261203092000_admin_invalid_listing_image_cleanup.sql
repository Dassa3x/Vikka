-- Day 1 (03 Dec 2026) - review follow-up (PR #16, legacy photo rows).
--
-- Question asked in review: can the owner of a photo row that breaks the
-- path rule (migration 20261203090000) still delete that row and its Storage
-- object when the account no longer meets the student-eligibility rule
-- (migration 20261203091000)?
--
-- Answer: no. The eligibility trigger on public.listing_images covers DELETE,
-- and the storage delete policy requires marketplace access, so an ineligible
-- owner can remove neither the row nor the object. The row stays inert (it is
-- never signed), so nothing is lost by leaving it, but it cannot be cleared
-- from the app.
--
-- This migration adds the operator cleanup for that case. It changes no
-- permission of the marketplace: nothing here is executable by anon or
-- authenticated, so no seller and no app admin gains a way to delete photo
-- rows. The SQL editor and server-side code with the service-role key can run
-- it, like every other administrative statement.
--
--   public.admin_listing_image_cleanup_candidates()
--     Every photo row whose path does not match its listing, with the scope
--     of the object key the row names.
--
--   public.admin_remove_invalid_listing_image(p_image_id uuid)
--     Deletes one such row and nothing else. It refuses a row whose path is
--     valid, so it cannot be used to remove a real photo row.
--
-- Both run from the SQL editor (or any session that is not a client role).
-- They also refuse anon and authenticated inside the function, so a later
-- GRANT cannot turn them into a client API.
--
-- Storage objects are never touched here:
--   * the key of an invalid row can name another seller's folder or another
--     listing's folder, so the object is not necessarily the seller's file;
--   * a SQL DELETE on storage.objects removes only the metadata row and leaves
--     the file in the bucket, and hosted projects reject direct SQL deletes on
--     Storage tables (Supabase docs, "Delete Objects"; Storage update of
--     05 Mar 2026).
-- docs/day1/photo-path-contract.md describes what to do with the object.

begin;

-- ===== Which folder does a key name? =====

-- 'other_seller'  the key is not in the listing's seller folder
-- 'other_listing' the key is in the seller folder, but not in this listing's
-- 'own_listing'   the key starts with '<seller_id>/<listing_id>'
-- 'unknown'       there is no key
create or replace function public.listing_image_object_scope(
  p_seller_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_storage_path is null or p_seller_id is null or p_listing_id is null then 'unknown'
    when split_part(p_storage_path, '/', 1) <> p_seller_id::text then 'other_seller'
    when split_part(p_storage_path, '/', 2) <> p_listing_id::text then 'other_listing'
    else 'own_listing'
  end;
$$;

comment on function public.listing_image_object_scope(uuid, uuid, text) is
  'Which folder a photo object key names, relative to the listing the row belongs to. Used by the operator cleanup.';

revoke all on function public.listing_image_object_scope(uuid, uuid, text)
  from public, anon, authenticated;

-- ===== Operator only =====

-- A client request always carries the JWT role anon or authenticated. The SQL
-- editor, a migration and a direct database session do not. The functions are
-- not executable by client roles; this check is the second layer.
create or replace function public.admin_listing_image_cleanup_candidates()
returns table (
  image_id uuid,
  listing_id uuid,
  seller_id uuid,
  listing_status text,
  storage_path text,
  object_scope text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.role()), '') in ('anon', 'authenticated') then
    raise exception 'Only a project operator can list invalid listing photo rows'
      using errcode = '42501';
  end if;

  return query
  select i.id,
         l.id,
         l.seller_id,
         l.status,
         i.storage_path,
         public.listing_image_object_scope(l.seller_id, l.id, i.storage_path)
  from public.listing_images i
  join public.listings l on l.id = i.listing_id
  where not public.is_listing_image_path(l.seller_id, l.id, i.storage_path)
  order by l.created_at, i.sort_order, i.id;
end;
$$;

comment on function public.admin_listing_image_cleanup_candidates() is
  'Operator read: every listing_images row whose path does not match its listing, with the scope of the object key. Not executable by client roles.';

revoke all on function public.admin_listing_image_cleanup_candidates()
  from public, anon, authenticated;

create or replace function public.admin_remove_invalid_listing_image(p_image_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing_id uuid;
  v_seller_id uuid;
  v_storage_path text;
  v_status_before text;
  v_status_after text;
begin
  if coalesce((select auth.role()), '') in ('anon', 'authenticated') then
    raise exception 'Only a project operator can remove an invalid listing photo row'
      using errcode = '42501';
  end if;

  select i.listing_id, l.seller_id, i.storage_path, l.status
    into v_listing_id, v_seller_id, v_storage_path, v_status_before
  from public.listing_images i
  join public.listings l on l.id = i.listing_id
  where i.id = p_image_id
  for update of i;

  if not found then
    raise exception 'Photo row not found'
      using errcode = 'P0002';
  end if;

  -- Only rows the path rule already excludes. A real photo row is never
  -- removed through this function.
  if public.is_listing_image_path(v_seller_id, v_listing_id, v_storage_path) then
    raise exception 'Only a photo row whose path does not match its listing can be removed this way'
      using errcode = '22023';
  end if;

  delete from public.listing_images
  where id = p_image_id;

  -- The trigger listing_images_reset_approved_status returns an approved
  -- listing to pending; the status after the delete is reported, not changed.
  select l.status into v_status_after
  from public.listings l
  where l.id = v_listing_id;

  return jsonb_build_object(
    'image_id', p_image_id,
    'listing_id', v_listing_id,
    'seller_id', v_seller_id,
    'storage_path', v_storage_path,
    'object_scope', public.listing_image_object_scope(v_seller_id, v_listing_id, v_storage_path),
    'storage_object_deleted', false,
    'listing_status_before', v_status_before,
    'listing_status_after', v_status_after
  );
end;
$$;

comment on function public.admin_remove_invalid_listing_image(uuid) is
  'Operator action: deletes one listing_images row whose path does not match its listing. Never touches storage.objects. Not executable by client roles.';

revoke all on function public.admin_remove_invalid_listing_image(uuid)
  from public, anon, authenticated;

commit;
