# Listing photo path contract

Day 1, 03 Dec 2026. Migration `20261203090000_listing_image_path_validation.sql`.

## The rule

Every row in `public.listing_images` stores the object key of a photo in the
private bucket `listing-review`. The key must be exactly:

    <listing.seller_id>/<listing.id>/<file name>

for the listing the row is attached to.

| Part | Requirement |
| --- | --- |
| whole path | at most 512 characters, exactly three `/`-separated parts |
| part 1 | the `seller_id` of the listing the row belongs to |
| part 2 | the `id` of that same listing |
| part 3 | one plain file name: 1 to 255 characters, not `.` or `..`, no leading or trailing space, no `/`, no `\`, no `?`, `#` or `%`, no control characters |

`sellerId` and `listingId` are compared as the database stores them
(`uuid::text`, lower-case).

## Where it is enforced

| Layer | What it does | What it cannot do |
| --- | --- | --- |
| Database trigger `listing_images_validate_path` (BEFORE INSERT OR UPDATE on `public.listing_images`) | Refuses every insert and update whose path does not match the listing. Applies to the app, PostgREST and any future write path. | Does not delete rows that already break the rule. |
| Storage policies `listing_storage_insert_own` / `listing_storage_delete_own` | The first folder must be the caller's own id and the second folder the id of a listing they own. | Only sees the object key, not the row. |
| Edge Function `listing-photo-urls` | Repeats the whole rule in TypeScript (`isListingImagePath` in `supabase/functions/_shared/listing-photo-urls.ts`) before any path is handed to Storage. A row that fails is not signed. | Never changes or deletes a row. |
| Frontend `services/listings.ts` | Builds the key as `${sellerId}/${listingId}/${safeName}`. | Client-side only; the three layers above are the rule. |

The database functions `public.is_listing_image_file_name(text)` and
`public.is_listing_image_path(uuid, uuid, text)` are immutable;
`public.listing_image_path_matches_listing(uuid, text)` looks the listing up.
None of them can be executed by `anon` or `authenticated`.

## Errors a client sees

| Situation | SQLSTATE | Message |
| --- | --- | --- |
| `listing_id` or `storage_path` is null | `23502` | `A photo needs a listing and a storage path` |
| The path does not match the listing | `23514` | `Photo path must be sellerId/listingId/fileName for the listing it belongs to` |

## Rows that predate the rule

The migration changes no existing row. A row that does not satisfy the rule is
inert:

- the Edge Function does not sign it, so the photo is not shown to anyone
  (owner, admin or guest);
- the row and the stored object stay in place;
- any `UPDATE` of the row is refused until the path is corrected, because the
  trigger validates every update; `DELETE` is not validated, so the owner can
  still remove the row through the normal delete path.

### Finding them

Run in the SQL editor (the functions are not executable by client roles):

```sql
select l.id as listing_id,
       l.seller_id,
       l.status,
       i.id as image_id,
       i.storage_path
from public.listing_images i
join public.listings l on l.id = i.listing_id
where not public.is_listing_image_path(l.seller_id, l.id, i.storage_path)
order by l.created_at, i.sort_order;
```

An empty result means every photo row matches its listing.

### Repairing one

1. Check whether the object exists under the correct key
   `<seller_id>/<listing_id>/<file name>` in the `listing-review` bucket.
2. If it does, point the row at that key:

   ```sql
   update public.listing_images
   set storage_path = '<seller_id>/<listing_id>/<file name>'
   where id = '<image_id>';
   ```

   The trigger accepts the update only when the new path matches the listing.
3. If it does not, delete the row and let the seller upload the photo again
   through the app:

   ```sql
   delete from public.listing_images where id = '<image_id>';
   ```

4. Changing or deleting a photo row of an **approved** listing returns that
   listing to `pending` (trigger `listing_images_reset_approved_status`).
   Approve it again with `public.admin_approve_listing` after the repair.

## Tests

| Layer | Where | Count |
| --- | --- | --- |
| SQL | `supabase/tests/listing_image_paths.test.sql` | 34 |
| Unit | `frontend/src/services/photos.test.ts`, "the Edge Function's path check" | 3 |
| Server smoke | `tools/local-supabase/src/smoke.ts`, group "Photo paths belong to their listing" | 9 |
| Integration | `frontend/tests/day1.integration.test.ts`, "never signs a photo row whose path does not belong to the listing" | 1 |
| Browser | `frontend/tests/e2e/day1.e2e.mjs` | photo links are loaded for guests and for the admin review |

## Not verified

Nothing in this document was run against the hosted Supabase project. The
steps for that are in `docs/day1/hosted-verification-checklist.md`.
