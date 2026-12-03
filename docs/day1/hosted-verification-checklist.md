# Hosted verification checklist

For the hosted Supabase project. **None of the steps below were run.** The
hosted project was paused and no project reference or credentials were
available on 03 Dec 2026, so everything in this branch was verified only
against `tools/local-supabase` (real migrations on PGlite, the same roles and
row-level security, the same Edge Function handler).

Run this list, in order, when the project is available. Tick a step only after
the stated check returned the stated result.

## 1. Apply the four new migrations

Files, in order:

1. `supabase/migrations/20261203090000_listing_image_path_validation.sql`
2. `supabase/migrations/20261203091000_student_eligibility.sql`
3. `supabase/migrations/20261203092000_admin_invalid_listing_image_cleanup.sql`
4. `supabase/migrations/20261203093000_storage_policy_folder_depth.sql`

`supabase db push` (or the SQL editor, whole file, in order). The second file
replaces functions that already exist from
`20261202110000_requests.sql` and
`20261202092000_registration_number_contract.sql`, so the project must be at
those migrations first. The third file adds two functions for the operator
and grants nothing to `anon` or `authenticated`. The fourth file recreates the
two storage policies of the second file, which counted the file name of an
object key as a folder; on a Supabase project `storage.foldername(name)`
returns the folders only, so those policies would have matched nothing.

Expected: all four files commit without error.

## 2. Check the objects in the database

```sql
-- Functions exist, are security definer where they read auth.users, and are
-- not executable by clients.
select p.proname,
       p.prosecdef,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'is_listing_image_file_name', 'is_listing_image_path',
    'listing_image_path_matches_listing', 'validate_listing_image_path',
    'is_student_email', 'is_eligible_student', 'has_marketplace_access',
    'require_marketplace_access', 'current_user_has_marketplace_access',
    'my_marketplace_eligibility', 'approved_listing_seller_status',
    'listing_image_object_scope', 'admin_listing_image_cleanup_candidates',
    'admin_remove_invalid_listing_image'
  )
order by p.proname;
```

Expected: `anon_exec = false` for every row except
`approved_listing_seller_status`; `auth_exec = false` for every row except
`current_user_has_marketplace_access`, `my_marketplace_eligibility` and
`approved_listing_seller_status`; `prosecdef = true` for everything except
`is_listing_image_file_name`, `is_listing_image_path`, `is_student_email` and
`listing_image_object_scope`.

```sql
-- Triggers are attached.
select tgname
from pg_trigger
where tgrelid in ('public.listings'::regclass, 'public.listing_images'::regclass)
  and not tgisinternal
order by tgname;
```

Expected to include `listings_require_marketplace_access_trigger`,
`listing_images_require_marketplace_access_trigger` and
`listing_images_validate_path`.

```sql
-- The two storage policies were replaced.
select policyname, cmd, qual
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname in ('listing_storage_insert_own', 'listing_storage_delete_own')
order by policyname;
```

Expected: two rows, `INSERT` and `DELETE`, both with
`cardinality(storage.foldername(name)) = 2` and
`storage.filename(name) not in ('.', '..')`. A `= 3` here means the policies
of migration `20261203091000` are still in place and no seller can upload or
delete a photo.

```sql
-- The helpers of the Storage schema, as the policies use them.
select storage.foldername('a/b/c.jpg') as folders,
       storage.filename('a/b/c.jpg') as file_name;
```

Expected: `{a,b}` and `c.jpg`.

## 3. Run the SQL tests on PostgreSQL 17

`supabase test db` (needs Docker) runs every file in `supabase/tests`,
including the four new ones. Locally the same files ran through the pgTAP
shim in `tools/local-supabase/src/pgtap-shim.sql`: 326 passed, 0 failed,
15 files.

Expected: the same counts, or a failure that is explained by a difference
between PGlite and the hosted database (see "Differences" below).

## 4. Deploy the Edge Function

    supabase functions deploy listing-photo-urls

It needs no secrets beyond the defaults (`SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`).

Expected: `POST` with 1 to 50 listing UUIDs returns `200` with `photos` and
`expiresIn`; 0 or 51 ids, or a non-UUID, returns `400`.

## 5. Auth settings

- "Confirm email" is on. The eligibility rule reads
  `auth.users.email_confirmed_at`; without confirmation nobody can post or
  request.
- "Secure email change" is on, so a requested address change only takes effect
  after the links sent to the current and the new address are opened.
- The app's origin is in the redirect allow list, and Email OTP Expiration is
  the value the team expects (1 hour by default).

`docs/day1/email-change-to-student.md` describes the flow, the recovery steps
and what the settings do.

## 6. One manual pass with real accounts

| Step | Expected |
| --- | --- |
| Sign up with `name@student.cinec.edu` | Confirmation mail; the account can browse, the dashboard says "Verification incomplete" |
| Sign up with a personal address | The form refuses it; no account is created |
| Save a registration number before the number is set | Stored once, upper-cased and trimmed; the dashboard then says "Verified student" |
| Post a listing with two photos | Draft, upload, submit; "Your listing is awaiting admin approval" |
| Try to post with a personal address or without a number, through the API | `42501` with hint `student_eligibility` |
| Guest opens an approved listing | Photos load; the seller card says "Confirmed CINEC student" |
| Admin opens the queue | Submitted photos load; approve and reject work; the audit log has both |
| Stop the photo function, reload the browse page | "Photos are temporarily unavailable" with "Try again"; no listing is shown as "No photo" |
| Sign in with a personal address, run the two requests of `docs/day1/email-change-to-student.md` with a `student.cinec.edu` address | Two emails, one to each address; after the first link `#message=Confirmation+link+accepted...`, after the second the account address is the student address |
| Save the registration number after the change | The dashboard says "Verified student" |

## 7. Legacy photo rows

```sql
select * from public.admin_listing_image_cleanup_candidates();
```

Expected: no rows on a project that was only ever written through the app. If
there are rows, repair or remove them as `docs/day1/photo-path-contract.md`
describes ("Repairing one", "Operator cleanup"). That function is not
executable by `anon` or `authenticated`; run it in the SQL editor.

If an object has to be deleted, do it through the Storage API or the
dashboard's Storage page, never with SQL on `storage.objects`.

## Differences to watch for

- **PostgreSQL version.** `tools/local-supabase` runs PGlite 0.6.1
  (PostgreSQL 19); `supabase/config.toml` targets 17. The SQL in both
  migrations uses nothing newer than 15.
- **pgTAP.** The shim only provides the functions the tests call. Real pgTAP
  may report a different plan mismatch if a test uses a function the shim
  implements differently.
- **`auth.role()`.** Both trigger functions skip the eligibility check unless
  the request carries the JWT role `anon` or `authenticated`. Confirm on the
  hosted project that PostgREST requests carry that claim (it is the default)
  and that the SQL editor and the service key do not (they must not be
  blocked by this rule).
- **Email change.** The local server was changed so that
  `PUT /auth/v1/user` with a new email only records a pending change and
  applies it when both links are opened, the first one answering
  "Confirmation link accepted. Please proceed to confirm link sent to the
  other email". On the hosted project this is the behaviour when "Secure
  email change" and "Confirm email" are on. The local server does not expire
  links, does not apply the rate limits and does not check the redirect allow
  list.
- **Storage deletes.** The local server models the Storage API; it does not
  show whether the hosted project rejects a direct SQL `DELETE` on
  `storage.objects`. Assume it does.
- **`storage.foldername` and `storage.filename`.** The local shim used to
  return the file name as a folder, which hid the defect fixed by migration
  `20261203093000`. It now follows the hosted definitions
  (supabase/storage, `migrations/tenant/0002-storage-schema.sql`, `0036`,
  `0060`, `0061`). `supabase/tests/storage_policy_folder_depth.test.sql` pins
  them.

## To undo

There is no down migration. To remove the four changes:

1. `drop trigger if exists listing_images_validate_path on public.listing_images;`
   `drop trigger if exists listings_require_marketplace_access_trigger on public.listings;`
   `drop trigger if exists listing_images_require_marketplace_access_trigger on public.listing_images;`
2. Drop the new functions
   (`validate_listing_image_path`, `listing_image_path_matches_listing`,
   `is_listing_image_path`, `is_listing_image_file_name`,
   `current_user_has_marketplace_access`, `require_marketplace_access`,
   `has_marketplace_access`, `is_eligible_student`, `is_student_email`,
   `my_marketplace_eligibility`, `approved_listing_seller_status`,
   `admin_remove_invalid_listing_image`, `admin_listing_image_cleanup_candidates`,
   `listing_image_object_scope`).
3. Re-run the earlier files that the second migration replaced:
   `20261202110000_requests.sql` (request functions and trigger) and
   `20261202092000_registration_number_contract.sql`
   (`set_my_registration_no`), and the storage policy definitions from
   `20261023120000_allow_approved_listing_photo_changes.sql`.
4. Redeploy the previous version of `listing-photo-urls`.
