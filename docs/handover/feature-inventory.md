# Vikka.lk feature inventory

Branch `arena/9153f600-vikka` (continuation of `arena/7e77686a-vikka`, PR
#16), base `main` at `5e066fb`. Updated on 03 Dec 2026 after the reports,
overdue, ratings, wishlist, notifications, onboarding, bug-fix and the Day 3
request work (cancellation window, return order, transaction issues, contact
details and pickup location). The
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
| Complete state machine enforced on the server | Implemented | `20261203102000_request_lifecycle.sql`; trigger for every writer; `request_lifecycle.test.sql` (76 tests) |
| Retries and double clicks are safe | Implemented | repeated decision, cancellation and confirmations return the current state — but only for authorised participants; see the next row |
| A cancelled request leaks no private state to anyone else | Implemented | `20261203110000_request_action_authorization.sql`: `cancel_request` authenticates and authorises the caller before **every** return path; an outsider who names any request id gets `42501` and no data; an unauthorised `confirm_handover` gets `42501`; the migration header records the line-by-line audit of every other request-action function (all clean). `cancel_authorization.test.sql` (33 tests, red without the migration), smoke group "Request actions authorise the caller" |
| Atomic overlap protection for accepted rentals | Implemented | GiST exclusion constraint plus a transaction lock per listing; `npm run test:concurrency` on real PostgreSQL 17 (8 simultaneous accepts, 5 rounds, control round without protection) |
| Rental availability shown to the requester | Implemented | `listing_booked_ranges`; booked dates on the listing page and in the request dialog |
| Correct price calculation stored with the request | Implemented | `agreed_price`, `rental_days` (daily price × days for rentals) |
| Agreed terms kept when the listing is edited later | Implemented | `listing_snapshot` at request time, `agreed_terms` at acceptance; acceptance refused when the terms changed |
| Contact details shared with the two participants from the moment a request is sent | Implemented | `20261203140000_contact_details_and_pickup.sql`: `request_contact_details` returns the other participant's full name, account email, saved contact phone (format-validated, `phone_verified = false`, never independently verified) and the listing pickup location; refused for cancelled and declined requests with a clear message; the registration number is never returned; outsiders get `42501`. `contact_details.test.sql` (36 tests), `requests.lifecycle.integration.test.ts`, `RequestsPanel.test.tsx`, smoke |
| Pickup location on a listing | Implemented | `listings.pickup_location` (optional, ≤ 200 chars), owner-editable like the other fields; step 4 of the listing wizard; shared only with the two participants of a request through `request_contact_details` — never in browse or the public listing page. `contact_details.test.sql` |
| Collection / handover and return confirmations | Implemented | `confirm_handover`, `confirm_return`; both participants confirm; a sale completes at handover. For a rental the agreed order: the **customer reports the return first**; the owner confirms receipt only after that, only when no issue is open, and the rental completes when both confirmations exist. One `return_reported` notification goes to the owner. `20261203130000_cancellation_window_and_return_order.sql`, `return_order.test.sql` (33 tests), `completed-item.integration.test.ts`, smoke |
| Cancellation after acceptance | Implemented — decision #13 Option A | `20261203130000_cancellation_window_and_return_order.sql`: a pending request can be withdrawn by the requester at any time; an accepted request can be cancelled by either participant only while `now() < decided_at + 24h`; the first handover confirmation closes cancellation for good with a clear `22023` message ("The handover has already started"); expired window, declined and completed requests each get their own message. The former raw constraint violation is gone. `RequestsPanel` hides the button through `canCancelRequest` (same rules, client-side hint only). `cancellation_window.test.sql` (45 tests, boundaries: exactly 24h refused, one millisecond before allowed), `RequestsPanel.test.tsx` |
| Transaction issues (report a problem, admin review) | Implemented | `20261203120000_request_issues.sql`: either participant reports an issue on a handed-over or completed request (3–1000 chars, one open report per participant per request); reporting never changes the request status or releases the booking; an open issue blocks the owner's return confirmation; admins list (`admin_list_request_issues`, open/resolved/dismissed/all) and resolve/dismiss with an optional note (`admin_resolve_request_issue`); the other participant is notified through the normal flow. `AdminRequestIssuesQueue` in the admin portal. `request_issues.test.sql` (29 tests), `AdminRequestIssuesQueue` wired in `App.tsx` |
| Requests that existed before the lifecycle migration | Implemented | never changed by the migration; they can be cancelled and replaced by a new request |
| Overdue rental detection and reporting | Implemented | `20261203104000_overdue_rentals.sql`: derived in `list_my_requests` in the Colombo time zone; shown on the request; `overdue_rentals.test.sql` (14 tests). No penalty and no reminder. A rental whose customer already reported the return is not derived as overdue (the report is a statement, not a verified fact) |
| "24-hour" cancellation rule | Implemented — decided on this branch | `24h_from_acceptance_before_handover`: the window starts at acceptance, either participant may cancel inside it, and the first handover confirmation closes it. No time-of-day return deadline is invented. `requirements-and-decisions.md` decision #1/#13 |

## 5. Student dashboard

| Feature | Status | Evidence |
| --- | --- | --- |
| Own listings with status, rejection reason and actions | Implemented | `MyListings`: Edit, Submit for review, Deactivate, Reactivate, Delete; a `transferred` listing shows its terminal status, hides Edit and Delete and cannot be opened in the wizard (`App.tsx`; `completed-item.integration.test.ts`) |
| Requests sent and received with the full lifecycle | Implemented | `RequestsPanel` (status badges, agreed terms, 24-hour deadline hint, handover/return confirmations in the agreed order, issue reports, contact details on request), `requests.lifecycle.integration.test.ts`, e2e |
| Rental date picker | Implemented | `RentalCalendar`: one month at a time, past and booked days disabled (the return day of a booking is part of the booking), pickup-then-return clicks, live total, client-side checks that mirror the server (`rentalDayCount` = return date − pickup date, 14-day limit, overlap); the server stays the authority. `RequestDialog.test.tsx` |
| Contact phone saved in account settings | Implemented | `20261203140000_contact_details_and_pickup.sql`: `set_my_contact_phone` strips spaces/dashes/dots/brackets, accepts `+94…`, `0094…`, `94…`, `0…` or a bare 9-digit Sri Lankan number and stores `+94` + 9 digits; an empty value clears it; anything else gets a clear `22023`. `ContactPhoneForm` in account settings shows the stored number as never verified. `contact_details.test.sql` |
| Rental Bookings, Purchases, Exchange Offers, Donation Requests | Implemented | views of the same requests filtered by listing type; they imply no payment, shipment or delivery |
| Wishlist | Implemented | `20261203106000_wishlist.sql`; private; a listing that stops being published stays in the list, marked; `wishlist.test.sql` (17 tests) |
| Reviews | Implemented | `20261203105000_ratings.sql`; one rating per participant of a completed request; cannot be changed or removed; `ratings.test.sql` (29 tests) |
| Notifications | Implemented | `20261203107000_notifications.sql`; written by the trigger on requests, plus `return_reported` when the customer reports a rental return (`20261203130000`); unread count in the dashboard; `notifications.test.sql` (32 tests), `return_order.test.sql`. Issue reports raise no notification; the other participant sees them on the request. No email or push notification |
| Invented statistics and misleading messages | Removed | the member-profile page with invented numbers, the phone-number claims and the "ready for backend integration" toast were removed; see `requirements-and-decisions.md` section 4 |

## 6. Admin

| Feature | Status | Evidence |
| --- | --- | --- |
| Pending queue, approve / reject, audit log | Implemented | `AdminPendingQueue`, `AdminAuditLog` |
| Listing reports with permission and audit checks | Implemented | `20261203103000_listing_reports.sql`; the report row keeps the reason, the description, the decision, the admin and the time; `listing_reports.test.sql` (33 tests) |
| Dispute handling between the two participants of a request | Implemented (report and review only) | `20261203120000_request_issues.sql`: either participant reports a transaction problem on a handed-over or completed request; the admin queue (`AdminRequestIssuesQueue`, "Transaction Issues" in the admin portal) lists open/resolved/dismissed/all with both participant names and resolves or dismisses with an optional note; an open issue blocks the owner's return confirmation until an admin decides. A cancellation records who cancelled and why. No automatic action, penalty or refund exists |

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
