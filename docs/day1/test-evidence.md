# Day 1 test evidence

Day 1 of the team plan is 02 Dec 2026. Everything below was run on 03 Dec 2026
on the branch `arena/7e77686a-vikka` (base `5e066fb`).

## Results

| Layer | Command | Result |
| --- | --- | --- |
| Migrations and SQL tests | `cd tools/local-supabase && npm run test:sql` | 20 migrations applied; 326 passed, 0 failed, 15 files |
| Server smoke test | `cd tools/local-supabase && npx tsx src/smoke.ts` | 128 passed, 0 failed, 128 checks |
| Frontend unit and component tests | `cd frontend && npm test` | 11 files, 96 tests passed (71 unit and component, 19 integration, 6 auth) |
| Frontend integration tests | included in `npm test` | 19 listing-flow tests and 6 auth tests passed against the local server |
| Frontend types | `cd frontend && npm run typecheck` | no errors |
| Frontend build | `cd frontend && npm run build` | succeeded; app 119.57 kB, CSS 66.15 kB, Supabase 214.38 kB, React 218.74 kB (gzip 32.92 / 14.99 / 55.16 / 68.27 kB) |
| Browser run | `cd frontend && npm run test:e2e` | 45 passed, 0 failed, 45 checks (dev server and production build) |

The four new migrations are `20261203090000_listing_image_path_validation.sql`,
`20261203091000_student_eligibility.sql`,
`20261203092000_admin_invalid_listing_image_cleanup.sql` and
`20261203093000_storage_policy_folder_depth.sql`. The SQL files added with
them are `supabase/tests/listing_image_paths.test.sql` (34),
`supabase/tests/day1_student_eligibility.test.sql` (77),
`supabase/tests/legacy_listing_image_cleanup.test.sql` (62) and
`supabase/tests/storage_policy_folder_depth.test.sql` (17).

## What the browser run covers

`frontend/tests/e2e/day1.e2e.mjs` drives Chromium against the running app and
the local server. Screenshots are in `docs/day1/screenshots/`.

- Seller signs in, is shown as a verified student, the wizard blocks an
  invalid step, shows photo previews and refuses a fourth photo
  (`05-wizard-review.png`).
- Submitting stores the listing and its two photos; the pending screen appears
  only after the save (`06-pending-success.png`).
- The pending listing is still there after a refresh (`07-my-listings-pending.png`).
- "Save draft & exit" stores a draft.
- The admin queue shows the two pending listings and no draft
  (`08-admin-queue.png`); the review screen loads the submitted photos
  (`09-admin-review.png`); reject is disabled until a reason is typed.
- Approve and reject are both written to the audit log with the reason
  (`10-admin-audit-log.png`).
- A guest in a separate browser session sees only approved listings, opens the
  listing and its photos, survives a refresh, is asked to sign in before
  sending a request and cannot open the dashboard (`01` to `03`).
- When the photo function answers with an error, the browse page and the
  detail page say "Photos are temporarily unavailable" with "Try again" and
  never show the listing as having no photos; "Try again" loads them.
- The seller of an approved listing is described as a confirmed student.
- A third session opens the listing by its link.
- The mobile browse view shows the listing with no sideways scroll
  (`04-browse-mobile.png`).
- A personal email address cannot create an account. A new student registers,
  lands in the dashboard with their own name, is shown as "Verification
  incomplete", cannot post a listing, becomes "Verified student" after saving
  a registration number, and can then open the wizard and log in again.
- A second user sends a request, cannot open the admin portal, and the seller
  accepts the request (`11-requests-received.png`).
- The seller sees the rejection reason (`12-my-listings-rejected.png`).
- No uncaught page errors and no server errors during the run.

## What the integration and SQL tests cover

- Guest browse shows approved listings only; pending, draft and rejected
  listings are hidden from other users.
- Photo rules: at most 3, JPG or PNG, 8 MB each, real image content, private
  bucket, path `userId/listingId/fileName`.
- Photo path contract (`docs/day1/photo-path-contract.md`): the path must name
  the seller and the listing the row belongs to; malformed paths, another
  seller's folder and another listing's folder are refused by the database
  trigger; a row that breaks the rule is never signed by the Edge Function.
  An eligible owner can still delete such a row; an owner who no longer meets
  the eligibility rule can delete neither the row nor its object.
- Storage policies: `storage.foldername(name)` returns the folders of a key
  without the file name and `storage.filename(name)` the last element, as on
  the hosted project. An eligible seller can upload and delete a
  `sellerId/listingId/fileName` key in their own listing folder; a nested key,
  a key ending in `..` and a key that names another seller's listing are
  refused; a seller without a registration number can do neither.
- Legacy photo rows (`docs/day1/photo-path-contract.md`, "Who can remove a
  legacy row" and "Operator cleanup"): the cleanup functions are not executable
  by guests, students or app admins, and refuse client roles inside the
  function; the candidates list shows exactly the invalid rows with the scope
  of their keys; the removal function refuses a valid or unknown id, deletes
  only the row, keeps every Storage object and returns an approved listing to
  `pending`. The service role removes an object of the seller's own listing
  folder through the Storage API; the object in another seller's folder stays.
- Photo links are requested in batches of at most 50 listing ids, the answers
  are merged, and a failed batch is reported with the listings it covers
  without hiding the listings themselves.
- A listing returns to pending when its photos change.
- Only an admin can approve or reject; an admin cannot decide on their own
  listing; a rejection needs a reason; the audit row is written in the same
  transaction. The decision functions keep their own role check.
- Student eligibility: only an account with a confirmed `student.cinec.edu`
  email and a saved registration number may create or change a listing, add or
  remove photos, upload or delete photo objects, and send, answer or cancel
  requests. A personal address, a look-alike domain, an unconfirmed address
  and a missing registration number are each refused with `42501` and the hint
  `student_eligibility`. An admin is allowed through the role. Reading is
  unchanged.
- A requested email change does not change the account until it is confirmed.
  With "Secure email change" on, one link goes to the current address and one
  to the new address: the first link opened changes nothing and is answered
  with "Confirmation link accepted. Please proceed to confirm link sent to the
  other email", the second one applies the change. A second request makes the
  earlier links stop working. A pending change does not change eligibility.
  After a confirmed change to a personal address new writes are refused and
  existing listings and photos are left untouched; a personal account that
  changes to a student address can save its registration number afterwards and
  sign in with the new address. The same flow was run as the two plain HTTP
  requests of `docs/day1/email-change-to-student.md`.
- Requests: no self-request, no request on an unapproved listing, one pending
  request per requester and listing, only the owner responds, only the
  requester cancels, rent dates must be present, increasing, not in the past
  and at most 14 days.
- Registration number is stored once, normalised and hidden from other users;
  it can only be claimed by a confirmed student address.
- Sign-up waits for the confirmation link when the project requires it, creates
  the profile with the trimmed name and the buyer role, and returns a session
  directly when it does not. A short password and a second sign-up for the
  same address are refused.
- Session: sign in, read the user, sign out, sign in again.
- Password reset: the recovery link gives a session, the new password works,
  the old one does not, the link cannot be reused, and asking for an unknown
  address neither fails nor sends mail.

## Not verified here

- **Hosted Supabase project.** No project reference or credentials were
  available, and there is no Docker in the sandbox, so the migrations were not
  applied to the hosted database. The steps for that are in
  `docs/day1/hosted-verification-checklist.md`; none of them were run.
- **Deno Edge Function entry point.** Deno is not installed, so
  `supabase/functions/listing-photo-urls/index.ts` was not executed. The same
  handler runs inside the local server and is covered by the smoke,
  integration and browser runs.
- **Email change on the hosted project.** The local server was changed so that
  a requested address change only takes effect after both links are opened,
  which is the hosted behaviour when "Secure email change" and "Confirm email"
  are on. The hosted settings were not read, and the local server does not
  send mail, expire links, apply the rate limits or check the redirect allow
  list.
- **Storage object deletion on the hosted project.** The smoke test deletes an
  object through the Storage API with the service role against the local
  server. On the hosted project that call was not made, and a direct SQL
  `DELETE` on `storage.objects` was not attempted.
- **Home page artwork.** The five Git LFS images in `frontend/src/assets`
  could not be downloaded in the sandbox, so the hero and the "Choose your
  way" cards show their alternative text there. Listing photos are unaffected.
- **Password length on the hosted project.** `supabase/config.toml` sets
  `minimum_password_length = 6`, while the app and the local server require 8.
  The app's own check is the stricter one; raising the hosted setting to 8 is
  a team decision.
- **Day 2 items.** Editing and deactivating a listing, completing or returning
  a request, and overlap protection for rentals are not part of Day 1.

## After Day 1 (03 Dec 2026)

The table at the top is the Day 1 record and was not changed. The same
commands were run again at the end of 03 Dec 2026, after the listing
management, discovery, request lifecycle, reports, overdue, ratings, wishlist,
notifications and onboarding work:

| Layer | Result |
| --- | --- |
| Migrations and SQL tests | 28 migrations applied; 604 passed, 0 failed, 23 files |
| Server smoke test | 134 passed, 0 failed, 134 checks |
| Concurrent accepts on PostgreSQL 17 | all checks passed (exit code 0) |
| Frontend unit, component and integration tests | 21 files, 178 tests passed |
| Frontend types | no errors |
| Frontend build | succeeded; app 161.52 kB, Supabase 214.38 kB, React 218.74 kB (gzip 42.15 / 55.16 / 68.27 kB) |
| Browser run | 59 passed, 0 failed, 59 checks |

The browser run now also covers the request lifecycle (accept, contact details
after acceptance, agreed amount, both handover confirmations, completion), a
rating left on the completed request, the notifications list and the unread
count, saving a listing to the wishlist, reporting a listing and the admin
resolving the report.

Hosted Supabase was still not available, so nothing in "Not verified here" has
changed.

## Bug-fix pass (03 Dec 2026, later the same day)

Three reproduced bugs were fixed on this branch after the table above. Every
number below is from a run in this checkout on 03 Dec 2026; the commands are
the ones a reviewer can repeat.

| Layer | Command | Result |
| --- | --- | --- |
| Migrations and SQL tests | `cd tools/local-supabase && npm run test:sql` | 696 passed, 0 failed, 25 files |
| Server smoke test | `cd tools/local-supabase && npx tsx src/smoke.ts` | 153 passed, 0 failed, 153 checks |
| Concurrent accepts on real PostgreSQL | `cd tools/local-supabase && npm run test:concurrency` | all checks passed (exit 0); embedded PostgreSQL 17.12.0-beta.19, 5 rounds × 8 simultaneous accepts + control |
| Frontend types | `cd frontend && npm run typecheck` | no errors |
| Frontend unit, component and integration tests | `cd frontend && npm test` | 22 files, 183 tests passed |
| Frontend build | `cd frontend && npm run build` | succeeded in 414 ms; app 162.16 kB, Supabase 214.38 kB, React 218.74 kB (gzip 42.31 / 55.16 / 68.27 kB) |

Regression proof (each new test file run with its fix migration removed, then
restored):

- `cancel_authorization.test.sql`: 32 passed / 1 failed without
  `20261203110000_request_action_authorization.sql` (the failing check is the
  outsider reading a cancelled request's private state), 33/0 with it.
- `completed_item_availability.test.sql`: 37 passed / 22 failed without
  `20261203111000_completed_item_availability.sql`, 59/0 with it.
- Smoke: 147 passed / 6 failed with both fix migrations removed — exactly the
  new "Request actions authorise the caller" and "Completed items are
  terminal" checks — 153/0 with them.

What each fix covers:

1. **P1, cancelled-request privacy leak.** `cancel_request` now authenticates
   and authorises before every return path; only the requester and the owner
   receive state, and their repeat cancels are side-effect-free. The migration
   header records the audit of every other request-action function.
2. **P2, completed items transactable again.** A completed non-rent request
   moves its listing to the new terminal `transferred` status (trigger
   `requests_mark_listing_transferred`); browse, detail, RLS and the photo
   function show only `approved`; new requests, accepts of stale pending
   requests and every owner write are refused with `22023`; rentals are
   excluded so returned items stay reusable; an idempotent backfill migrates
   existing completed transactions. Frontend: status label, filter, badge,
   hidden Edit/Delete and a wizard guard.
3. **P2, cancellation after one handover confirmation — NOT fixed.** No
   partial-handover rule exists in the decisions, so the behaviour is left as
   is and documented (`requirements-and-decisions.md` decision #13 asks the
   team to choose option A or B). The inventory marks the feature Partial; no
   test asserts the broken behaviour as correct.

Not run here, with the exact blocker:

- **Hosted Supabase**: the project is paused; everything above is the local
  harness (PGlite with the real migrations) plus embedded PostgreSQL 17. None
  of it is a hosted result.
- **Browser e2e** (`frontend npm run test:e2e`): Playwright browsers are not
  installed and `npx playwright install chromium` fails — the download host
  `cdn.playwright.dev` refuses the connection ("Client network socket
  disconnected before secure TLS connection was established"); the sandbox
  egress allow list does not include it.
- **Git LFS images**: retrieval blocked; details and evidence in
  `feature-inventory.md` section 8 and `requirements-and-decisions.md`
  decision #10. The build bundles the pointer files as 0.13 kB images.
