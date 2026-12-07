-- Keep the staging listing-storage delete policy aligned with the guarded
-- owner statuses. Completed transfers do not retain an owner delete path.
begin;

drop policy if exists listing_storage_delete_own on storage.objects;
create policy listing_storage_delete_own
on storage.objects
for delete to authenticated
using (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 2
  and storage.filename(name) not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1 from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated', 'awaiting_payment')
  )
);

commit;
