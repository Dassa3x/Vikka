# Day 1 test evidence

Day 1 of the team plan is 02 Dec 2026. Everything below was run on 03 Dec 2026
on the branch `arena/7e77686a-vikka` (base `5e066fb`).

## Results

| Layer | Command | Result |
| --- | --- | --- |
| Migrations and SQL tests | `cd tools/local-supabase && npm run test:sql` | 18 migrations applied; 247 passed, 0 failed, 13 files |
| Server smoke test | `cd tools/local-supabase && npx tsx src/smoke.ts` | 98 passed, 0 failed, 98 checks |
| Frontend unit and component tests | `cd frontend && npm test` | 11 files, 96 tests passed (71 unit and component, 19 integration, 6 auth) |
| Frontend integration tests | included in `npm test` | 19 listing-flow tests and 6 auth tests passed against the local server |
| Frontend types | `cd frontend && npm run typecheck` | no errors |
| Frontend build | `cd frontend && npm run build` | succeeded; app 119.60 kB, CSS 66.15 kB, Supabase 214.38 kB, React 218.74 kB (gzip 32.92 / 14.99 / 55.16 / 68.27 kB) |
| Browser run | `cd frontend && npm run test:e2e` | 45 passed, 0 failed, 45 checks (dev server and production build) |

The two new migrations are `20261203090000_listing_image_path_validation.sql`
and `20261203091000_student_eligibility.sql`. The SQL files added with them are
`supabase/tests/listing_image_paths.test.sql` (34) and
`supabase/tests/day1_student_eligibility.test.sql` (77).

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
  trigger; a row that breaks the rule is never signed by the Edge Function and
  can still be deleted by its owner.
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
- A requested email change does not change the account until the new address
  is confirmed; after a confirmed change to a personal address new writes are
  refused and existing listings are left untouched.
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
  a requested address change only takes effect after confirmation, which is
  the hosted default when "Secure email change" is on. The hosted setting was
  not read.
- **Home page artwork.** The five Git LFS images in `frontend/src/assets`
  could not be downloaded in the sandbox, so the hero and the "Choose your
  way" cards show their alternative text there. Listing photos are unaffected.
- **Password length on the hosted project.** `supabase/config.toml` sets
  `minimum_password_length = 6`, while the app and the local server require 8.
  The app's own check is the stricter one; raising the hosted setting to 8 is
  a team decision.
- **Day 2 items.** Editing and deactivating a listing, completing or returning
  a request, and overlap protection for rentals are not part of Day 1.
