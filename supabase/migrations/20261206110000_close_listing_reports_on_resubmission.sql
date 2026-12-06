-- A reported listing leaves the active Reports queue when its seller
-- resubmits it for approval. Keep the report row and record why/when it closed.

begin;

create or replace function public.resolve_listing_reports_on_resubmission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is distinct from 'pending'
     and new.status = 'pending'
     and (select auth.uid()) = new.seller_id then
    -- Preserve every report row, while closing the active report lifecycle and
    -- attributing the status change to the seller's resubmission.
    update public.listing_reports
    set status = 'resolved',
        resolved_at = now(),
        resolved_by = (select auth.uid()),
        resolution_note = 'Seller corrected and resubmitted this listing for admin approval.',
        updated_at = now()
    where listing_id = new.id
      and status = 'open';
  end if;

  return new;
end;
$$;

revoke all on function public.resolve_listing_reports_on_resubmission()
  from public, anon, authenticated;

drop trigger if exists listings_resolve_reports_on_resubmission on public.listings;
create trigger listings_resolve_reports_on_resubmission
after update on public.listings
for each row
when (old.status is distinct from 'pending' and new.status = 'pending')
execute function public.resolve_listing_reports_on_resubmission();

commit;
