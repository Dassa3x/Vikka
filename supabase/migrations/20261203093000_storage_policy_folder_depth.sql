-- Day 1 (03 Dec 2026) - review follow-up (PR #16, storage policies).
--
-- Migration 20261203091000 recreated listing_storage_insert_own and
-- listing_storage_delete_own with
--
--   cardinality(storage.foldername(name)) = 3
--   and (storage.foldername(name))[3] not in ('.', '..')
--
-- On a Supabase project storage.foldername(name) returns the folders of the
-- key WITHOUT the file name (supabase/storage, migrations/tenant/
-- 0002-storage-schema.sql; unchanged by 0036, 0060 and 0061):
--
--   storage.foldername('seller/listing/photo.jpg') = {seller, listing}
--   storage.filename('seller/listing/photo.jpg')   = 'photo.jpg'
--
-- so the cardinality of every key the app writes is 2, the two policies
-- matched nothing, and a seller could neither upload nor delete a photo.
--
-- The local test server defined storage.foldername as
-- string_to_array(name, '/'), which includes the file name, so the local
-- tests passed. Its shim now follows the hosted definition.
--
-- This migration recreates both policies with the hosted definition. Nothing
-- else changes: same bucket, same seller folder, same listing folder, same
-- eligibility check, same listing statuses. The file name itself is validated
-- by the trigger on public.listing_images (public.is_listing_image_file_name);
-- the policy only refuses a key that has more or fewer than three parts or
-- whose last part is '.' or '..'.

begin;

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
      and l.status in ('draft', 'pending', 'rejected', 'approved')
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
      and l.status in ('draft', 'pending', 'rejected', 'approved')
  )
);

commit;
