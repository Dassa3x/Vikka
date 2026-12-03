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
| Storage policies `listing_storage_insert_own` / `listing_storage_delete_own` (recreated by `20261203093000_storage_policy_folder_depth.sql`) | The key must have exactly two folders (`cardinality(storage.foldername(name)) = 2`, the file name is not a folder) and its last element must not be `.` or `..`; the first folder must be the caller's own id and the second folder the id of a listing they own. | Only sees the object key, not the row. |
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
  trigger validates every update;
- `DELETE` is not validated by the path trigger, but the student-eligibility
  trigger covers `DELETE` as well (see "Who can remove a legacy row").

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

The same list, with the folder each key names, is available as a function
(migration `20261203092000_admin_invalid_listing_image_cleanup.sql`):

```sql
select * from public.admin_listing_image_cleanup_candidates();
```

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
3. If it does not, remove the row with the operator cleanup below and let the
   seller upload the photo again through the app.
4. Changing or deleting a photo row of an **approved** listing returns that
   listing to `pending` (trigger `listing_images_reset_approved_status`).
   Approve it again with `public.admin_approve_listing` after the repair.

## Who can remove a legacy row

Review question (PR #16): can the owner of a legacy row delete the row and its
Storage object when the account no longer meets the student-eligibility rule?

**No, neither.** The eligibility trigger
`listing_images_require_marketplace_access_trigger` runs before every `DELETE`
by a client role, and the storage policy `listing_storage_delete_own` requires
marketplace access. The row stays inert, so nothing is shown and nothing is
lost, but the owner cannot clear it from the app.

| Who | The row in `public.listing_images` | The object in `listing-review` |
| --- | --- | --- |
| Owner, eligible | Deleted through the normal delete path | Deleted only when the key has exactly three parts and names the owner's own listing folder. A nested key is refused by the policy. |
| Owner, not eligible (no registration number, personal address, unconfirmed address) | Refused: `42501` `Only accounts with a confirmed student.cinec.edu email and a saved registration number can add or remove listing photos` | 0 rows deleted |
| Another user | 0 rows deleted (no policy matches the row) | 0 rows deleted |
| App admin (`admin` role) | 0 rows deleted (no delete policy for admins); no access to the cleanup functions | 0 rows deleted |
| Operator (SQL editor, or server code with the service-role key) | `public.admin_remove_invalid_listing_image` | Never by that function |

`storage_path` is unique, so the key of a legacy row is never the key of a
valid row: the object it names, if it exists, is referenced by nothing else.

## Operator cleanup

Migration `20261203092000_admin_invalid_listing_image_cleanup.sql`. It adds
two functions and changes no permission of the marketplace. Neither function
is executable by `anon` or `authenticated` (an app admin included), and both
refuse client roles inside the function as well.

### 1. List the rows

```sql
select * from public.admin_listing_image_cleanup_candidates();
```

`object_scope` says which folder the key of the row names, relative to the
listing the row belongs to:

| `object_scope` | The key names | What to do with the object |
| --- | --- | --- |
| `other_seller` | a folder that is not the listing's seller | Nothing. It is not this seller's file and may be another user's photo. |
| `other_listing` | the seller's folder, but another listing's folder | Nothing. It is not this listing's file. |
| `own_listing` | this listing's folder, with a key the rule does not accept (nested folder, trailing space, over-long name) | Leave it. Delete it only if the seller asks, and then through the Storage API or the dashboard's Storage page, never with SQL. |

### 2. Remove the row

```sql
select public.admin_remove_invalid_listing_image('<image_id>');
```

The function deletes the row and nothing else. It returns, for the change
ticket:

```json
{"image_id": "...", "listing_id": "...", "seller_id": "...",
 "storage_path": "...", "object_scope": "other_seller",
 "storage_object_deleted": false,
 "listing_status_before": "approved", "listing_status_after": "pending"}
```

- A row whose path is valid is refused (`22023`), so the function cannot be
  used to remove a real photo row.
- An unknown id is refused (`P0002`).
- An approved listing returns to `pending`, as for every photo change.
  Approve it again with `public.admin_approve_listing`.
- No Storage object is deleted. A SQL `DELETE` on `storage.objects` would
  remove only the metadata row and leave the file in the bucket, and hosted
  projects reject direct SQL deletes on Storage tables (Supabase docs,
  "Delete Objects"; Storage update of 05 Mar 2026).

### 3. The object, only if the seller asks

For an `own_listing` key the seller may ask for the file to be removed. Do it
with the Storage API from a trusted environment
(`storage.from('listing-review').remove([key])` with the service-role key) or
in the dashboard under Storage. Never for `other_seller` or `other_listing`
keys.

## Tests

| Layer | Where | Count |
| --- | --- | --- |
| SQL | `supabase/tests/listing_image_paths.test.sql` | 34 |
| SQL | `supabase/tests/legacy_listing_image_cleanup.test.sql` (the table and the cleanup above) | 62 |
| SQL | `supabase/tests/storage_policy_folder_depth.test.sql` (the hosted definition of `storage.foldername` and the storage policies) | 17 |
| Unit | `frontend/src/services/photos.test.ts`, "the Edge Function's path check" | 3 |
| Server smoke | `tools/local-supabase/src/smoke.ts`, group "Photo paths belong to their listing" | 9 |
| Server smoke | `tools/local-supabase/src/smoke.ts`, group "Legacy photo cleanup" | 9 |
| Integration | `frontend/tests/day1.integration.test.ts`, "never signs a photo row whose path does not belong to the listing" | 1 |
| Browser | `frontend/tests/e2e/day1.e2e.mjs` | photo links are loaded for guests and for the admin review |

## Not verified

Nothing in this document was run against the hosted Supabase project. The
steps for that are in `docs/day1/hosted-verification-checklist.md`. In
particular, on the hosted project the Storage API deletion of step 3 and the
rejection of direct SQL deletes on `storage.objects` were not exercised; the
local server models the Storage API, not the hosted one.
