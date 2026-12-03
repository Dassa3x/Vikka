# Hosted verification checklist

For the hosted Supabase project. **None of the steps below were run.** The
hosted project was paused and no project reference or credentials were
available on 03 Dec 2026, so everything in this branch was verified only
against `tools/local-supabase` (real migrations on PGlite, the same roles and
row-level security, the same Edge Function handler).

Run this list, in order, when the project is available. Tick a step only after
the stated check returned the stated result.

## 1. Apply the two new migrations

Files, in order:

1. `supabase/migrations/20261203090000_listing_image_path_validation.sql`
2. `supabase/migrations/20261203091000_student_eligibility.sql`

`supabase db push` (or the SQL editor, whole file, in order). The second file
replaces functions that already exist from
`20261202110000_requests.sql` and
`20261202092000_registration_number_contract.sql`, so the project must be at
those migrations first.

Expected: both files commit without error.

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
    'my_marketplace_eligibility', 'approved_listing_seller_status'
  )
order by p.proname;
```

Expected: `anon_exec = false` for every row except
`approved_listing_seller_status`; `auth_exec = false` for every row except
`current_user_has_marketplace_access`, `my_marketplace_eligibility` and
`approved_listing_seller_status`; `prosecdef = true` for everything except
`is_listing_image_file_name`, `is_listing_image_path` and `is_student_email`.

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
select policyname, cmd
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname in ('listing_storage_insert_own', 'listing_storage_delete_own')
order by policyname;
```

Expected: two rows, `INSERT` and `DELETE`.

## 3. Run the SQL tests on PostgreSQL 17

`supabase test db` (needs Docker) runs every file in `supabase/tests`,
including the two new ones. Locally the same files ran through the pgTAP shim
in `tools/local-supabase/src/pgtap-shim.sql`: 247 passed, 0 failed, 13 files.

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
  after the new address is confirmed.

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

## 7. Legacy photo rows

Run the query in `docs/day1/photo-path-contract.md` ("Finding them").
Expected: no rows on a project that was only ever written through the app. If
there are rows, repair them as that document describes.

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
  applies it when the link is opened. On the hosted project this is the
  default behaviour when "Secure email change" is on.

## To undo

There is no down migration. To remove both changes:

1. `drop trigger if exists listing_images_validate_path on public.listing_images;`
   `drop trigger if exists listings_require_marketplace_access_trigger on public.listings;`
   `drop trigger if exists listing_images_require_marketplace_access_trigger on public.listing_images;`
2. Drop the new functions
   (`validate_listing_image_path`, `listing_image_path_matches_listing`,
   `is_listing_image_path`, `is_listing_image_file_name`,
   `current_user_has_marketplace_access`, `require_marketplace_access`,
   `has_marketplace_access`, `is_eligible_student`, `is_student_email`,
   `my_marketplace_eligibility`, `approved_listing_seller_status`).
3. Re-run the earlier files that the second migration replaced:
   `20261202110000_requests.sql` (request functions and trigger) and
   `20261202092000_registration_number_contract.sql`
   (`set_my_registration_no`), and the storage policy definitions from
   `20261023120000_allow_approved_listing_photo_changes.sql`.
4. Redeploy the previous version of `listing-photo-urls`.
