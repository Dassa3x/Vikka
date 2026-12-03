# Day 1 test evidence

Day 1 of the team plan is 02 Dec 2026. Everything below was run on 03 Dec 2026
on the branch `arena/7e77686a-vikka` (base `5e066fb`).

## Results

| Layer | Command | Result |
| --- | --- | --- |
| Migrations and SQL tests | `cd tools/local-supabase && npm run test:sql` | 16 migrations applied; 134 passed, 0 failed, 11 files |
| Server smoke test | `cd tools/local-supabase && npx tsx src/smoke.ts` | 62 passed, 0 failed, 62 checks |
| Frontend unit and component tests | `cd frontend && npm test` | 8 files, 64 tests passed |
| Frontend integration test | included in `npm test` (`tests/day1.integration.test.ts`) | 12 tests passed against the local server |
| Frontend types | `cd frontend && npm run typecheck` | no errors |
| Frontend build | `cd frontend && npm run build` | succeeded; app 111.63 kB, Supabase 214.38 kB, React 218.74 kB (gzip 30.91 / 55.16 / 68.27 kB) |
| Browser run | `cd frontend && npm run test:e2e` | 32 passed, 0 failed, 32 checks (dev server and production build) |

## What the browser run covers

`frontend/tests/e2e/day1.e2e.mjs` drives Chromium against the running app and
the local server. Screenshots are in `docs/day1/screenshots/`.

- Seller signs in, the wizard blocks an invalid step, shows photo previews and
  refuses a fourth photo (`05-wizard-review.png`).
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
- A third session opens the listing by its link.
- The mobile browse view shows the listing with no sideways scroll
  (`04-browse-mobile.png`).
- A second user sends a request, cannot open the admin portal, and the seller
  accepts the request (`11-requests-received.png`).
- The seller sees the rejection reason (`12-my-listings-rejected.png`).
- No uncaught page errors and no server errors during the run.

## What the integration and SQL tests cover

- Guest browse shows approved listings only; pending, draft and rejected
  listings are hidden from other users.
- Photo rules: at most 3, JPG or PNG, 8 MB each, real image content, private
  bucket, path `userId/listingId/fileName`.
- A listing returns to pending when its photos change.
- Only an admin can approve or reject; an admin cannot decide on their own
  listing; a rejection needs a reason; the audit row is written in the same
  transaction.
- Requests: no self-request, no request on an unapproved listing, one pending
  request per requester and listing, only the owner responds, only the
  requester cancels, rent dates must be present, increasing, not in the past
  and at most 14 days.
- Registration number is stored once, normalised and hidden from other users.

## Not verified here

- **Hosted Supabase project.** No project reference or credentials were
  available, and there is no Docker in the sandbox, so the migrations were not
  applied to the hosted database.
- **Deno Edge Function entry point.** Deno is not installed, so
  `supabase/functions/listing-photo-urls/index.ts` was not executed. The same
  handler runs inside the local server and is covered by the smoke,
  integration and browser runs.
- **Home page artwork.** The five Git LFS images in `frontend/src/assets`
  could not be downloaded in the sandbox, so the hero and the "Choose your
  way" cards show their alternative text there. Listing photos are unaffected.
- **Day 2 items.** Editing and deactivating a listing, completing or returning
  a request, and overlap protection for rentals are not part of Day 1.
