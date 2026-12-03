-- Day 1 (03 Dec 2026) - Malsha + Dulakmi: a listing photo path must belong to
-- the listing it is attached to.
--
-- Review finding (PR #16, private photo access): public.listing_images.storage_path
-- was never validated. The insert policy only checked that the caller owns the
-- listing, so a seller could save a path that points into another user's
-- folder or at another listing's photo. The listing-photo-urls Edge Function
-- then handed that path to Storage to be signed.
--
-- Rule (the Edge Function repeats the same check before anything is signed):
--   storage_path = '<listing.seller_id>/<listing.id>/<file name>'
--   * exactly three '/'-separated parts;
--   * part 1 is the seller id of the listing the row belongs to;
--   * part 2 is that listing's id;
--   * part 3 is a plain file name: 1-255 characters, no '/', no backslash,
--     no '?', '#' or '%', no control characters, no leading or trailing
--     space, and not '.' or '..'.
--
-- Enforced by a BEFORE INSERT OR UPDATE trigger, so it applies to every
-- writer: the app, PostgREST and any future update path.
--
-- Legacy rows are NOT deleted or changed by this migration. A row that does
-- not satisfy the rule is inert: the Edge Function refuses to sign it, so the
-- photo is not shown, while the row and the stored object stay in place.
-- docs/day1/photo-path-contract.md describes how to review and repair them.

begin;

-- ===== Pure helpers =====

create or replace function public.is_listing_image_file_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_name is not null
     and char_length(p_name) between 1 and 255
     and p_name not in ('.', '..')
     and p_name = btrim(p_name)
     and position('/' in p_name) = 0
     and position(chr(92) in p_name) = 0
     and position('?' in p_name) = 0
     and position('#' in p_name) = 0
     and position('%' in p_name) = 0
     and p_name !~ '[[:cntrl:]]';
$$;

comment on function public.is_listing_image_file_name(text) is
  'True when the text is a safe single file name for a listing photo.';

create or replace function public.is_listing_image_path(
  p_seller_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_seller_id is not null
     and p_listing_id is not null
     and p_storage_path is not null
     and char_length(p_storage_path) <= 512
     -- Rebuilding the path from its first three parts proves that it has
     -- exactly three parts: no nested folders, no trailing slash.
     and p_storage_path = p_seller_id::text
                          || '/' || p_listing_id::text
                          || '/' || split_part(p_storage_path, '/', 3)
     and public.is_listing_image_file_name(split_part(p_storage_path, '/', 3));
$$;

comment on function public.is_listing_image_path(uuid, uuid, text) is
  'True when storage_path is sellerId/listingId/fileName for the given seller and listing.';

-- ===== Lookup against the real listing =====

create or replace function public.listing_image_path_matches_listing(
  p_listing_id uuid,
  p_storage_path text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.listings l
    where l.id = p_listing_id
      and public.is_listing_image_path(l.seller_id, l.id, p_storage_path)
  );
$$;

comment on function public.listing_image_path_matches_listing(uuid, text) is
  'True when the path names the actual seller and id of the listing the photo row belongs to.';

revoke all on function public.is_listing_image_file_name(text)
  from public, anon, authenticated;

revoke all on function public.is_listing_image_path(uuid, uuid, text)
  from public, anon, authenticated;

revoke all on function public.listing_image_path_matches_listing(uuid, text)
  from public, anon, authenticated;

-- ===== Trigger =====

create or replace function public.validate_listing_image_path()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.listing_id is null or new.storage_path is null then
    raise exception 'A photo needs a listing and a storage path'
      using errcode = '23502';
  end if;

  if not public.listing_image_path_matches_listing(new.listing_id, new.storage_path) then
    raise exception 'Photo path must be sellerId/listingId/fileName for the listing it belongs to'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_listing_image_path()
  from public, anon, authenticated;

drop trigger if exists listing_images_validate_path on public.listing_images;

create trigger listing_images_validate_path
before insert or update on public.listing_images
for each row
execute function public.validate_listing_image_path();

comment on column public.listing_images.storage_path is
  'Object key in the private listing-review bucket: sellerId/listingId/fileName. Validated on insert and update; the Edge Function validates again before signing. Rows that predate the rule are left in place and are never signed until they are corrected.';

commit;
