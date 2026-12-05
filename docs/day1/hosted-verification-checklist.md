# Hosted verification checklist

For the hosted Supabase project. **None of the steps below were run.** The
hosted project was paused and no project reference or credentials were
available on 03 Dec 2026, so everything in this branch was verified only
against `tools/local-supabase` (real migrations on PGlite, the same roles and
row-level security, the same Edge Function handler), plus real PostgreSQL 17
for the concurrency test.

> **04 Dec 2026 update — this list has now been run against staging.** The
> Supabase connector became available and the hosted project
> (`fywxlfuusftsqbosxdzq`, `vikka-staging`) was brought up in order:
> 8 → 33 migrations applied (25 pending, each fetched from the pinned commit
> `863408c` and SHA-256 verified before execution), the objects of section 2
> checked, the `listing-review` bucket confirmed private, and
> `listing-photo-urls` deployed with `verify_jwt = false`. The flows of
> section 6 were walked through with real accounts.
>
> That pass found and fixed a real defect: nothing granted the service role
> SELECT on the listings schema, so the photo function answered 500 on any
> hosted project. Migration `20261204120000_grant_service_role_reads.sql`
> adds the per-column grants and
> `supabase/tests/service_role_grants.test.sql` pins them.
>
> `docs/day1/staging-readiness-2026-12-04.md` §7 is the record of what passed,
> what changed and what is still blocked (the Cloudflare Preview build and the
> five LFS images). `docs/day1/scripts/verify-staging.sh` re-checks sections 2,
> 4, 7 and 8 automatically against any rebuilt staging project.

Run this list, in order, when the project is available. Tick a step only after
the stated check returned the stated result.

## 1. Apply the new migrations

This branch adds **23 migrations** on top of `main` at `5e066fb`. The hosted
project was paused before any of them was applied and its exact state is
unknown, so start with:

    supabase migration list
    supabase db push

`db push` applies every migration not yet recorded in
`supabase_migrations.schema_migrations`, in timestamp order, and never rewrites
an applied one. Files, in order:

1. `supabase/migrations/20261202090000_seed_campus_categories.sql`
2. `supabase/migrations/20261202091000_signup_profile_full_name.sql`
3. `supabase/migrations/20261202092000_registration_number_contract.sql`
4. `supabase/migrations/20261202093000_listing_guarantee_options.sql`
5. `supabase/migrations/20261202100000_moderation_audit.sql`
6. `supabase/migrations/20261202110000_requests.sql`
7. `supabase/migrations/20261203090000_listing_image_path_validation.sql`
8. `supabase/migrations/20261203091000_student_eligibility.sql`
9. `supabase/migrations/20261203092000_admin_invalid_listing_image_cleanup.sql`
10. `supabase/migrations/20261203093000_storage_policy_folder_depth.sql`
11. `supabase/migrations/20261203100000_listing_management.sql`
12. `supabase/migrations/20261203101000_browse_listings.sql`
13. `supabase/migrations/20261203102000_request_lifecycle.sql`
14. `supabase/migrations/20261203103000_listing_reports.sql`
15. `supabase/migrations/20261203104000_overdue_rentals.sql`
16. `supabase/migrations/20261203105000_ratings.sql`
17. `supabase/migrations/20261203106000_wishlist.sql`
18. `supabase/migrations/20261203107000_notifications.sql`
19. `supabase/migrations/20261203110000_request_action_authorization.sql`
20. `supabase/migrations/20261203111000_completed_item_availability.sql`
21. `supabase/migrations/20261203120000_request_issues.sql`
22. `supabase/migrations/20261203130000_cancellation_window_and_return_order.sql`
23. `supabase/migrations/20261203140000_contact_details_and_pickup.sql`

Order dependencies (`db push` handles them automatically because it applies in
timestamp order):

- File 8 replaces functions that already exist from files 3 and 6, so the
  project must be at those migrations first.
- File 10 recreates the two storage policies of file 8, which counted the file
  name of an object key as a folder; on a Supabase project
  `storage.foldername(name)` returns the folders only, so those policies would
  have matched nothing.
- File 13 replaces the request functions of file 6 with the lifecycle versions
  (`submit_request`, `respond_to_request`, `cancel_request`,
  `confirm_handover`, `confirm_return`, `request_contact_details`,
  `list_my_requests`).
- File 19 recreates `cancel_request` (file 13's version returned an
  already-cancelled request to any caller before checking participation — the
  privacy leak fixed on this branch). Its header records the line-by-line
  audit of every other request-action function.
- File 20 recreates `listings_enforce_owner_rules` (file 11),
  `requests_apply_listing_rules` and `respond_to_request` (file 13), widens
  the `listings` status check with the terminal `transferred` status, adds the
  `requests_mark_listing_transferred` trigger, and ends with an idempotent
  backfill for existing completed transactions (section 8).

Expected: all files commit without error. A migration that fails halfway is
wrapped in its own transaction by the Supabase CLI; fix forward with a new
migration file, never by editing an applied one.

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
-- The terminal-status objects of migration 20261203111000.
select tgname
from pg_trigger
where tgrelid = 'public.requests'::regclass
  and not tgisinternal
order by tgname;
```

Expected to include `requests_mark_listing_transferred`.

```sql
select conname, pg_get_constraintdef(oid) as def
from pg_constraint
where conrelid = 'public.listings'::regclass
  and contype = 'c'
  and conname in ('listings_status_check')
order by conname;
```

Expected: the check lists `draft`, `pending`, `approved`, `rejected`,
`deactivated` **and `transferred`**. Without `transferred` every completed
sale fails with `listings_status_check` when the trigger writes the new
status.

```sql
-- The authorisation-fixed and recreated request functions (migration
-- 20261203110000 and 20261203111000).
select p.proname,
       p.pronargs,
       p.prosecdef,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'cancel_request', 'respond_to_request', 'confirm_handover',
    'confirm_return', 'requests_apply_listing_rules',
    'listings_enforce_owner_rules'
  )
order by p.proname, p.pronargs;
```

Expected: `cancel_request` exists with 2 arguments (uuid, text) only — the
1-argument version was dropped — `prosecdef = true` and `auth_exec = true`
for all of them, `anon_exec = false` for all of them.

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

```sql
-- The Day 3 objects (migrations 20261203120000, 20261203130000,
-- 20261203140000): the issue table with its RLS policy, the new columns and
-- the request functions those migrations created or replaced.
select table_name, rowsecurity
from pg_tables
where schemaname = 'public' and table_name = 'request_issues';

select polname
from pg_policy
where polrelid = 'public.request_issues'::regclass;

select table_name, column_name
from information_schema.columns
where table_schema = 'public'
  and (table_name, column_name) in (
    ('profiles', 'contact_phone'),
    ('listings', 'pickup_location')
  )
order by table_name;

select p.proname, p.pronargs, p.prosecdef,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'report_request_issue', 'my_request_issues',
    'admin_list_request_issues', 'admin_resolve_request_issue',
    'request_contact_details', 'set_my_contact_phone',
    'cancel_request', 'confirm_return', 'list_my_requests'
  )
order by p.proname, p.pronargs;

select pg_get_constraintdef(oid) as def
from pg_constraint
where conrelid = 'public.notifications'::regclass
  and contype = 'c' and conname = 'notifications_kind_check';
```

Expected: `request_issues` exists with `rowsecurity = true` and one policy
`request_issues_read_participants_or_admin`; both new columns exist; every
listed function exists with `anon_exec = false`, `auth_exec = true` and
`prosecdef = true`, `report_request_issue` with 3 arguments and
`admin_resolve_request_issue` with 3 arguments; the notifications kind check
lists `return_reported`.

## 3. Run the SQL tests on PostgreSQL 17

`supabase test db` (needs Docker) runs every file in `supabase/tests`.
Locally the same files ran through the pgTAP shim in
`tools/local-supabase/src/pgtap-shim.sql` on 03 Dec 2026: **696 passed,
0 failed, 25 files**, including the two files added for this branch's bug
fixes (`cancel_authorization.test.sql`, 33 tests;
`completed_item_availability.test.sql`, 59 tests). The existing lifecycle,
ratings and request files (604 tests before the fixes) all stayed green.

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
| Complete a sale: owner accepts, both participants confirm the handover | The request is completed; the listing shows "Transferred" in the owner's list with no Edit or Delete; it disappears from Browse and Detail for everyone; a second student who requests it (through the API) is refused with "This item has already been transferred…"; a completed rental instead keeps its listing published |
| Complete a rental: accept, both confirm the handover, then the return | The customer sees "Report return" and the owner sees a disabled "Confirm receipt" with "The customer has not reported the return yet…"; after the customer reports, the owner can confirm receipt; the rental completes when both confirm; the listing stays published and the dates are free again |
| Cancel an accepted request | Either participant sees "Cancel accepted request" with the 24-hour deadline in Colombo time; after the first handover confirmation the button is gone and the API refuses with "The handover has already started"; after the window the API refuses with the deadline date |
| Report a transaction issue on a handed-over rental | The reporter sees "Issue reported"; the other participant sees the report on the request; the owner's receipt confirmation is blocked until an admin resolves or dismisses it in "Transaction Issues"; the decision accepts an optional note |
| Save a contact phone in account settings | `0712 345 678` is stored as `+94712345678` and shown to the other participant with "(not verified)"; an invalid format is refused with "Enter a Sri Lankan phone number…"; removing it clears the number |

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

## 8. Verify the completed-transaction backfill

Migration `20261203111000_completed_item_availability.sql` ends with an
idempotent backfill: every listing that is `approved` or `deactivated` and has
at least one **completed non-rent** request is moved to `transferred`. This
covers transactions completed on the hosted project before the migration
existed. No manual action is required, but verify it after the push:

```sql
-- Must return 0: no published listing may still carry a completed
-- non-rent request.
select count(*)
from public.listings l
where l.status in ('approved', 'deactivated')
  and exists (
    select 1 from public.requests r
    where r.listing_id = l.id
      and r.status = 'completed'
      and r.request_type <> 'rent'
  );
```

Expected: `0`.

```sql
-- The two counts must agree. A listing is transferred exactly when one of
-- its non-rent requests completed; distinct because legacy data could hold
-- two completed requests on one listing.
select
  (select count(*) from public.listings where status = 'transferred')
    as transferred_listings,
  (select count(distinct r.listing_id)
     from public.requests r
    where r.status = 'completed'
      and r.request_type <> 'rent')
    as completed_items;
```

Expected: equal numbers. If they differ, stop and investigate before
publishing the frontend: a higher `completed_items` means a completed
transaction the backfill missed (impossible through the API after the
migration), a higher `transferred_listings` means a listing was marked
without a completed request.

Notes for the operator:

- The backfill writes no `listing_moderation_log` rows (these are not
  moderation actions) and does not touch requests, reviews, notifications or
  the rental `booked ranges`.
- Rentals are excluded on purpose: a returned item stays published and can be
  rented again.
- Re-running the migration file is safe; the backfill is idempotent.

## 9. Release order: Supabase migrations vs the frontend publish

The repository contains **no Cloudflare or hosting configuration** — no
`wrangler.toml`, no `_headers`, no `_redirects`, no Pages/Workers config; the
frontend is a static Vite build (`frontend/dist`) served by hosting configured
outside this repository, and the Supabase project is managed through the
Supabase CLI/dashboard. Nothing in the hosting settings was inspected or
changed from this sandbox; the owner should confirm the CDN cache behaviour
of the frontend host when publishing.

Both orders are safe, because the new frontend tolerates a database that does
not know `transferred` yet, and the old frontend degrades honestly against one
that does. **Recommended: apply the migrations first, then publish the
frontend**, so the server-side enforcement is live for everyone immediately.

1. **Migrations first, frontend after.** Completed Sell/Exchange/Donate items
   leave browse and detail for everyone at once (`fetchListingById` and the
   RLS only read `approved`). The old frontend still in the CDN shows such a
   listing in "My listings" under the label "Changes requested" (its status
   map does not know the word) and still offers Edit/Delete; those actions
   then fail with the database message *"This listing was transferred after a
   completed request and can no longer be changed"* (`22023`), which the UI
   surfaces as an error. Degraded but honest, and it disappears when the new
   frontend publishes.
2. **Frontend first, migrations after.** The new UI's "Transferred" filter,
   badge and wizard guard never match anything until the migration runs, and
   nothing errors. Completed items remain fully transactable until the
   migration lands — the bug is not yet fixed for users during that window.

The Day 3 migrations (`20261203120000`–`20261203140000`) strengthen this
recommendation: the Day 3 frontend calls RPCs that only exist after they run
(`report_request_issue`, `my_request_issues`,
`admin_list_request_issues`, `admin_resolve_request_issue`,
`set_my_contact_phone`, the recreated `request_contact_details`,
`confirm_return` and `cancel_request`), so publishing it first makes the
issue, phone and pickup forms fail with database errors. Migrations first
with the old frontend still published is safe: the server enforces the
24-hour cancellation window and the customer-first return order, the old
"Show contact details" button simply receives more fields than it shows, and
the old UI's post-handover cancel or owner-first return attempts fail with
the clear business-rule messages instead of silent success.

Do not roll the frontend back to a version that does not know the
`transferred` status while the migrations are applied: rolled-back owners
would see Edit/Delete on transferred listings that the database refuses. If a
rollback is unavoidable, apply it together with the migration rollback in
"To undo" below.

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

There is no down migration. To remove the Day 1 changes (files 7 to 10):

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

To undo the two bug-fix migrations (files 19 and 20) — **not recommended**,
because undoing file 19 re-introduces the cancelled-request privacy leak:

1. `drop trigger if exists requests_mark_listing_transferred on public.requests;`
2. Re-run the earlier definitions that files 19 and 20 replaced:
   `20261203102000_request_lifecycle.sql` (`cancel_request`,
   `respond_to_request`, `requests_apply_listing_rules`) and
   `20261203100000_listing_management.sql`
   (`listings_enforce_owner_rules`). Re-running a whole earlier file also
   rewrites its other objects, so extract the three function bodies instead
   if the intermediate files must stay applied.
3. Narrow the status checks back: `listings_status_check` on `public.listings`
   and the `previous_status` / `new_status` checks on
   `public.listing_moderation_log` lose `transferred`.
4. Decide per listing what to do with rows already marked `transferred`
   (there is no safe automatic way back to `approved`); the request and
   rating history is untouched either way.

The three Day 3 migrations (files 21 to 23) implement agreed behaviour and
should not be undone; if a rollback is unavoidable, drop
`public.request_issues` (with its policy and the four issue functions),
re-run the earlier definitions of `cancel_request`, `confirm_return` and
`request_contact_details` from `20261203110000_request_action_authorization.sql`
and `20261203102000_request_lifecycle.sql`, drop `profiles.contact_phone` and
`listings.pickup_location`, and restore the `notifications_kind_check`
without `return_reported`. Issue reports, saved phone numbers and pickup
locations are lost with the columns; request history is untouched.
