# Vikka.lk feature inventory

Branch `arena/9153f600-vikka` (continuation of `arena/7e77686a-vikka`, PR
#16), base `main` at `5e066fb`. Updated on 03 Dec 2026 after the reports,
overdue, ratings, wishlist, notifications, onboarding and bug-fix work. The
first version of this inventory was a read-only inventory taken before the
handover work; the rows below were re-read from the code, the migrations and
the tests after the listing, discovery and request work landed. Nothing here
is a plan.

Legend

- **Implemented** – code, database rule and UI exist and were exercised by a
  local test in this branch.
- **Partial** – exists but does not meet the agreed behaviour.
- **Missing** – not present.
- **Unverified** – implemented, but the check that proves it has not been run
  (here: on hosted Supabase, because the project is paused).

"Verified locally" always means the local Supabase-compatible harness
(`tools/local-supabase`, PGlite + the real migrations) and, for concurrency,
real PostgreSQL 17 through `npm run test:concurrency`. It is not a hosted
Supabase result.

## 1. Accounts and eligibility

| Feature | Status | Evidence |
| --- | --- | --- |
| Sign up, log in, log out, session, password reset | Implemented (local), Unverified (hosted) | `frontend/tests/day1.auth.test.ts`, `tools/local-supabase/src/auth.ts`, e2e |
| Student-only marketplace writes (confirmed `student.cinec.edu` email + saved registration number, or admin) | Implemented | `20261203091000_student_eligibility.sql`, `day1_student_eligibility.test.sql` (77 tests) |
| Registration number: set once, never changed by the student | Implemented | `20261202092000_registration_number_contract.sql` |
| Change the account email to a student address | Partial by decision | Hosted GoTrue needs two confirmations and has no in-app form; see `docs/day1/email-change-to-student.md` |
| Guided onboarding for a new account | Implemented | `OnboardingChecklist` on the dashboard: four steps derived from the database, each with the action that completes it |

## 2. Listings

| Feature | Status | Evidence |
| --- | --- | --- |
| Create a draft listing, upload up to 3 JPG/PNG photos (8 MB each) to the private bucket | Implemented | `frontend/src/services/listings.ts`, storage and path tests |
| Photo path contract `sellerId/listingId/fileName` | Implemented | `20261203090000_listing_image_path_validation.sql`, 34 tests |
| Submit for review; admin approve / reject with a mandatory reason; audit row; no self-approval | Implemented | `20261202100000_moderation_audit.sql`, moderation tests |
| Approved listings visible to guests with short-lived signed photos | Implemented | Edge Function `listing-photo-urls`, `day1.integration.test.ts`, e2e |
| Legacy photo rows are inert and cannot be deleted by clients | Implemented | `20261203092000_admin_invalid_listing_image_cleanup.sql`, 62 tests |
| Open or continue a saved draft | Implemented | `My Listings` lists drafts; Edit opens the wizard with the saved values |
| Edit an own listing (draft, rejected, pending, approved) with correct permissions | Implemented | `20261203100000_listing_management.sql`, `listing_management.test.sql` (37 tests), `listings.test.ts` (30 tests) |
| Correct and resubmit a rejected listing | Implemented | status moves `rejected → draft / pending`; "Submit for review" in `My Listings` |
| Replace or remove photos with re-review | Implemented | adding or removing a photo on an approved listing returns it to `pending`; removal in the wizard |
| Deactivate a listing without destroying transaction history | Implemented | `deactivated` status and `deactivated_at`; `My Listings` actions |
| Protect transaction history against listing deletion | Implemented | `ON DELETE RESTRICT` on requests, moderation log, reports and ratings; trigger `listings_prevent_history_loss()` |
| A completed Sell / Exchange / Donate item leaves the marketplace for good | Implemented | `20261203111000_completed_item_availability.sql`: terminal `transferred` status written by trigger `requests_mark_listing_transferred` when a non-rent request completes; browse, detail, RLS and the photo function only ever show `approved`; new requests, accepts of pending requests and every owner write on a transferred listing are refused with `22023`; `completed_item_availability.test.sql` (59 tests, 22 red without the migration), `completed-item.integration.test.ts` (5 tests), smoke group "Completed items are terminal" |
| A returned rental stays reusable | Implemented | the trigger skips `request_type = 'rent'`; `completed_item_availability.test.sql`, `completed-item.integration.test.ts`, smoke |
| Existing completed transactions are migrated safely | Implemented | idempotent backfill at the end of `20261203111000`; operator verification queries in `docs/day1/hosted-verification-checklist.md` section 8 |

## 3. Discovery

| Feature | Status | Evidence |
| --- | --- | --- |
| Search by keyword | Implemented | `browse_listings` RPC; every word must appear in title, description, location or category name; `browse_listings.test.sql` (40 tests) |
| Type and category filters | Implemented | server-side in `browse_listings` |
| Price range, condition, sorting | Implemented | server-side; sorts `newest`, `oldest`, `price_asc`, `price_desc`, `title` |
| Pagination | Implemented | 12 per page, at most 60 per call; `total_count` from the same query |
| Filters, search, sort and page in the URL | Implemented | `#/browse?type=&q=&category=&min=&max=&condition=&sort=&page=` |
| Loading, empty, error and retry states | Implemented | `Browse`, `Home`, `Detail` |

## 4. Requests

| Feature | Status | Evidence |
| --- | --- | --- |
| Send a Rent / Sell / Exchange / Donate request; owner and type derived from the listing | Implemented | `20261202110000_requests.sql`, request tests |
| Owner accept / reject; requester cancels a pending request | Implemented | `respond_to_request`, `cancel_request` |
| Self-request, unapproved listing, invalid rental dates, duplicate pending request are refused | Implemented | database triggers and unique index |
| Complete state machine enforced on the server | Implemented | `20261203102000_request_lifecycle.sql`; trigger for every writer; `request_lifecycle.test.sql` (75 tests) |
| Retries and double clicks are safe | Implemented | repeated decision, cancellation and confirmations return the current state — but only for authorised participants; see the next row |
| A cancelled request leaks no private state to anyone else | Implemented | `20261203110000_request_action_authorization.sql`: `cancel_request` authenticates and authorises the caller before **every** return path; an outsider who names any request id gets `42501` and no data; an unauthorised `confirm_handover` gets `42501`; the migration header records the line-by-line audit of every other request-action function (all clean). `cancel_authorization.test.sql` (33 tests, red without the migration), smoke group "Request actions authorise the caller" |
| Atomic overlap protection for accepted rentals | Implemented | GiST exclusion constraint plus a transaction lock per listing; `npm run test:concurrency` on real PostgreSQL 17 (8 simultaneous accepts, 5 rounds, control round without protection) |
| Rental availability shown to the requester | Implemented | `listing_booked_ranges`; booked dates on the listing page and in the request dialog |
| Correct price calculation stored with the request | Implemented | `agreed_price`, `rental_days` (daily price × days for rentals) |
| Agreed terms kept when the listing is edited later | Implemented | `listing_snapshot` at request time, `agreed_terms` at acceptance; acceptance refused when the terms changed |
| Contact details shared with the two participants after acceptance | Implemented | `request_contact_details`: full name and account email of the other participant, nothing before acceptance, never the registration number |
| Collection / handover and return confirmations | Implemented | `confirm_handover`, `confirm_return`; both participants confirm; a sale completes at handover |
| Cancellation after acceptance | **Partial — known defect (P2), fix blocked on a team decision** | Either participant can cancel a pending or an accepted request; reason, who and when are stored. But once the **first** handover confirmation is recorded the row matches no branch of `requests_completion_fields` (`20261203102000_request_lifecycle.sql`), so `cancel_request` fails with the raw constraint violation instead of cancelling, and the UI still offers the button (`RequestsPanel.tsx` `canCancel` ignores `owner_handover_confirmed_at` / `requester_handover_confirmed_at`). The same trap exists for `confirm_return` retries. No partial-handover rule exists in `requirements-and-decisions.md`; open decision #13 asks the team to choose A (cancellation stops after the first confirmation) or B (cancellation stays possible until both confirm, with the confirmation history preserved). Until then the defect is documented, not silently fixed |
| Requests that existed before the lifecycle migration | Implemented | never changed by the migration; they can be cancelled and replaced by a new request |
| Overdue rental detection and reporting | Implemented | `20261203104000_overdue_rentals.sql`: derived in `list_my_requests` in the Colombo time zone; shown on the request; `overdue_rentals.test.sql` (14 tests). No penalty and no reminder |
| "24-hour" cancellation rule | Unresolved | no such rule exists in the repository or in the team plan; see `requirements-and-decisions.md` |

## 5. Student dashboard

| Feature | Status | Evidence |
| --- | --- | --- |
| Own listings with status, rejection reason and actions | Implemented | `MyListings`: Edit, Submit for review, Deactivate, Reactivate, Delete; a `transferred` listing shows its terminal status, hides Edit and Delete and cannot be opened in the wizard (`App.tsx`; `completed-item.integration.test.ts`) |
| Requests sent and received with the full lifecycle | Implemented | `RequestsPanel`, `requests.lifecycle.integration.test.ts`, e2e |
| Rental Bookings, Purchases, Exchange Offers, Donation Requests | Implemented | views of the same requests filtered by listing type; they imply no payment, shipment or delivery |
| Wishlist | Implemented | `20261203106000_wishlist.sql`; private; a listing that stops being published stays in the list, marked; `wishlist.test.sql` (17 tests) |
| Reviews | Implemented | `20261203105000_ratings.sql`; one rating per participant of a completed request; cannot be changed or removed; `ratings.test.sql` (29 tests) |
| Notifications | Implemented | `20261203107000_notifications.sql`; written by the trigger on requests; unread count in the dashboard; `notifications.test.sql` (32 tests). No email or push notification |
| Invented statistics and misleading messages | Removed | the member-profile page with invented numbers, the phone-number claims and the "ready for backend integration" toast were removed; see `requirements-and-decisions.md` section 4 |

## 6. Admin

| Feature | Status | Evidence |
| --- | --- | --- |
| Pending queue, approve / reject, audit log | Implemented | `AdminPendingQueue`, `AdminAuditLog` |
| Listing reports with permission and audit checks | Implemented | `20261203103000_listing_reports.sql`; the report row keeps the reason, the description, the decision, the admin and the time; `listing_reports.test.sql` (33 tests) |
| Dispute handling between the two participants of a request | Missing | a cancellation records who cancelled and why; there is no dispute process |

## 7. Priority 2 items

| Feature | Status | Evidence |
| --- | --- | --- |
| Ratings limited to completed transactions | Implemented | `ratings.test.sql` (29 tests), `ratings.integration.test.ts` |
| Overdue detection and owner reporting | Implemented | `overdue_rentals.test.sql` (14 tests); derived, with no penalty and no reminder |
| Wishlist | Implemented | `wishlist.test.sql` (17 tests), `wishlist-notifications.integration.test.ts` |
| In-app notifications | Implemented | `notifications.test.sql` (32 tests), `wishlist-notifications.integration.test.ts` |
| Public reviews with the reviewer's name | Missing | the listing page shows only the seller's average score and the number of ratings |
| Email or push notifications | Missing | out of scope on this branch |

## 8. Handover material

| Item | Status |
| --- | --- |
| Root `README.md` | Rewritten: real stack, how to run it, tests, verification status |
| `docs/listings-schema-draft.md`, `docs/moderation-contract.md`, `docs/admin-qa-matrix.md`, `docs/supabase-auth-rls-test-evidence.md` | October drafts and staging notes; several rules were superseded (student eligibility, photo path, storage folder depth) |
| `docs/day1/hosted-verification-checklist.md` | Maintained; nothing on it has been run against hosted Supabase |
| Git LFS assets | **Blocked — not retrieved.** The 5 hero/handoff images (`handoff-campus.png`, `handoff-carton-illustrated.png`, `handoff-pusher.png`, `handoff-receiver.png`, `vikka-hero-campus.webp`) are pointer files in this checkout and stay that way: `git-lfs` is not installed, `apt-get install git-lfs` finds no package (no root for the dpkg lock), the binary download from `release-assets.githubusercontent.com` and the LFS object hosts (`github-cloud.githubusercontent.com`, `media.githubusercontent.com`) all fail with a TLS reset — the sandbox egress allow list covers only `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org` and `pypi.org`. The LFS batch API itself answers (signed hrefs), but a `codeload` tarball of the branch was verified to contain only the pointer files, never the binaries. No artwork was replaced or invented. The production build succeeds but bundles the 131-byte pointers as the images (0.13 kB assets); run `git lfs pull` from an unrestricted network before the next hosted deploy. The two logo SVGs are regular files and unaffected |
| Local harness | `tools/local-supabase` with SQL tests, smoke test, concurrency test and seed data |
