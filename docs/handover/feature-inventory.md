# Vikka.lk feature inventory (03 Dec 2026)

Branch `arena/7e77686a-vikka`, base `main` at `5e066fb`. Read-only inventory taken
before the handover work. Every status below was read from the code, the
migrations and the tests in this branch; nothing here is a plan.

Legend

- **Implemented** – code, database rule and UI exist and were exercised by a
  local test in this branch.
- **Partial** – exists but does not meet the agreed behaviour.
- **Missing** – not present.
- **Unverified** – implemented, but the check that proves it has not been run
  (here: on hosted Supabase, because the project is paused).

"Verified locally" always means the local Supabase-compatible harness
(`tools/local-supabase`, PGlite + the real migrations). It is not a hosted
Supabase result.

## 1. Accounts and eligibility

| Feature | Status | Evidence |
| --- | --- | --- |
| Sign up, log in, log out, session, password reset | Implemented (local), Unverified (hosted) | `frontend/tests/day1.auth.test.ts`, `tools/local-supabase/src/auth.ts`, e2e |
| Student-only marketplace writes (confirmed `student.cinec.edu` email + saved registration number, or admin) | Implemented | `20261203091000_student_eligibility.sql`, `day1_student_eligibility.test.sql` (77 tests) |
| Registration number: set once, never changed by the student | Implemented | `20261202092000_registration_number_contract.sql` |
| Change the account email to a student address | Partial by decision | Hosted GoTrue needs two confirmations and has no in-app form; see `docs/day1/email-change-to-student.md` |
| Guided onboarding for a new account | Partial | Account Settings explains what is missing; there is no step-by-step onboarding |

## 2. Listings

| Feature | Status | Evidence |
| --- | --- | --- |
| Create a draft listing, upload up to 3 JPG/PNG photos (8 MB each) to the private bucket | Implemented | `frontend/src/services/listings.ts`, storage and path tests |
| Photo path contract `sellerId/listingId/fileName` | Implemented | `20261203090000_listing_image_path_validation.sql`, 34 tests |
| Submit for review; admin approve / reject with a mandatory reason; audit row; no self-approval | Implemented | `20261202100000_moderation_audit.sql`, moderation tests |
| Approved listings visible to guests with short-lived signed photos | Implemented | Edge Function `listing-photo-urls`, `day1.integration.test.ts`, e2e |
| Legacy photo rows are inert and cannot be deleted by clients | Implemented | `20261203092000_admin_invalid_listing_image_cleanup.sql`, 62 tests |
| Open or continue a saved draft | Missing | `updateDraftListing` exists but no screen calls it |
| Edit an own listing (draft, rejected, pending, approved) with correct permissions | Missing | RLS allows updates only for draft/pending/rejected |
| Correct and resubmit a rejected listing | Missing | no resubmit path in the UI |
| Replace or remove photos with re-review | Partial | adding a photo to an approved listing returns it to `pending`; removing a photo has no UI |
| Deactivate a listing without destroying transaction history | Missing | `deactivated` status does not exist |
| Protect transaction history against listing deletion | Missing | `requests.listing_id` is `on delete cascade` |

## 3. Discovery

| Feature | Status | Evidence |
| --- | --- | --- |
| Search by keyword | Partial | server-side `ilike` on title and description; the local REST stand-in does not implement PostgREST `or`, so it is not exercised locally |
| Type and category filters | Implemented | server-side filters in `fetchApprovedListings` |
| Price range, condition, sorting | Partial | applied in the browser to the first 60 rows only (`BROWSE_LIMIT = 60`) |
| Pagination | Missing | one page of at most 60 rows |
| Loading, empty, error and retry states | Implemented | `Browse`, `Home`, `Detail` |

## 4. Requests

| Feature | Status | Evidence |
| --- | --- | --- |
| Send a Rent / Sell / Exchange / Donate request; owner and type derived from the listing | Implemented | `20261202110000_requests.sql`, request tests |
| Owner accept / reject; requester cancels a pending request | Implemented | `respond_to_request`, `cancel_request` |
| Self-request, unapproved listing, invalid rental dates, duplicate pending request are refused | Implemented | database triggers and unique index |
| Complete state machine enforced on the server | Partial | only `pending → accepted / rejected / cancelled`; no completion or return |
| Retries and double clicks are safe | Partial | a repeated decision raises "already been decided" instead of returning the current state |
| Atomic overlap protection for accepted rentals | Missing | every response carries `overlap_protected: false` |
| Rental availability shown to the requester | Missing | detail page says dates are "requested, not reserved" |
| Correct price calculation stored with the request | Missing | no agreed price or rental days are stored |
| Agreed terms kept when the listing is edited later | Missing | requests store no snapshot |
| Contact details shared with the two participants after acceptance | Missing | no contact field is exposed anywhere |
| Collection / handover and return confirmations | Missing | – |
| Cancellation after acceptance | Missing | only pending requests can be cancelled |
| "24-hour" cancellation rule | Unresolved | no such rule exists in the repository or in the team plan; see `requirements-and-decisions.md` |

## 5. Student dashboard

| Feature | Status | Evidence |
| --- | --- | --- |
| Own listings with status and rejection reason | Implemented (read-only) | `MyListings` |
| Requests sent and received with statuses and owner decisions | Implemented | `RequestsPanel` |
| Bookings (rentals) with dates and status | Missing | navigation entry only |
| Wishlist, Reviews, Notifications | Missing | navigation entries that open a "later release" placeholder |
| Purchases, Exchange Offers, Donation Requests | Missing | navigation entries only |
| Invented statistics and misleading messages | Present | fake "Kasun's student profile" page (★ 4.9 from 12 reviews, 8 exchanges), home page claims that a phone number is shared, Unsplash thumbnails in the hero, "prototype action" toast on buttons without a handler |

## 6. Admin

| Feature | Status | Evidence |
| --- | --- | --- |
| Pending queue, approve / reject, audit log | Implemented | `AdminPendingQueue`, `AdminAuditLog` |
| Report and dispute handling with permission and audit checks | Missing | "Report this listing" opens an information page |

## 7. Priority 2 items

| Feature | Status |
| --- | --- |
| Ratings and reviews limited to completed transactions | Missing |
| Overdue detection and owner reporting | Missing |
| Wishlist | Missing |
| In-app notifications | Missing |

## 8. Handover material

| Item | Status |
| --- | --- |
| Root `README.md` | Outdated: describes React Native / Expo, Express, MySQL and a `dev` branch, and links to `docs/requirements/`, which does not exist |
| `docs/listings-schema-draft.md`, `docs/moderation-contract.md`, `docs/admin-qa-matrix.md`, `docs/supabase-auth-rls-test-evidence.md` | October drafts and staging notes; several rules were superseded (student eligibility, photo path, storage folder depth) |
| `docs/day1/hosted-verification-checklist.md` | Maintained; nothing on it has been run against hosted Supabase |
| Git LFS assets | Pointer files in this checkout; `git lfs pull` was not run, so the real images were not checked |
| Local harness | `tools/local-supabase` with SQL tests, smoke test and seed data |
