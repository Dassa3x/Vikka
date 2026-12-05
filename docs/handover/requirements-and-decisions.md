# Agreed requirements, old proposals and open decisions

## 1. Where the requirements come from

| Source | Date | Standing |
| --- | --- | --- |
| Team delivery plan `Vikka_Team_Tasks_02_Dec_2026.pdf` (Day 1–4, planning basis `5e066fb`) | 02 Dec 2026 | Agreed team decisions |
| Product owner instructions for this branch (handover scope, priorities, testing and security rules) | 03 Dec 2026 | Agreed, latest |
| `docs/day1/*.md` (photo path contract, email change, hosted checklist, test evidence) | 02–03 Dec 2026 | Agreed contracts of the Day 1 work |
| `docs/listings-schema-draft.md`, `docs/moderation-contract.md`, `docs/admin-qa-matrix.md`, `docs/supabase-auth-rls-test-evidence.md` | Oct 2026 | Old drafts and staging notes, **not** requirements |
| Root `README.md` | 03 Dec 2026 | Rewritten on this branch: describes the real stack, how to run it, the tests and the verification status |

The team plan states that its author reviewed sources only and did not verify
the live Supabase or Cloudflare state.

## 2. Agreed rules (latest explicit decisions)

- Listing photos: at most 3 images, JPG or PNG, 8 MB each. Changing this needs a
  team decision.
- Listings are reviewed by an admin before they are public. Admins cannot
  approve their own listing. A rejection needs a reason, and the decision and
  the audit row are written together.
- Only an account with a confirmed `student.cinec.edu` email and a saved
  registration number may write to the marketplace (or an admin account).
- The request owner and type are derived from the listing; a client never sends
  an owner id. Self-requests, requests on unapproved listings and invalid
  rental dates are refused.
- Day 1 froze the states `pending → accepted | rejected | cancelled`.
  Completion and return were deferred to Day 2, and atomic no-overlap
  acceptance to Day 2. Rental bookings must not be presented as confirmed
  until overlap protection passes.
- Day 2: requests UI and owner decisions, atomic rental overlap and date
  checks, sent/received statuses, listing edit and deactivate, "agreed
  verification/cancellation rules".
- Day 3: Rent / Sell / Exchange / Donate core paths, completion and handover
  status, cross-role and mobile tests, core feature freeze.
- This branch has implemented the Day 2 and Day 3 request items:
  `pending → accepted | rejected | cancelled`,
  `accepted → handed_over (rent) | completed (sale, exchange, donate) |
  cancelled`, `handed_over → completed`; overlap protection for accepted
  rentals that holds under simultaneous accepts; agreed terms and amount
  stored with the request; contact details (name, account email, saved phone
  number when present, listing pickup location) shared with the two
  participants from the moment a request is sent and no longer shared once
  it is cancelled or declined; the 24-hour cancellation window and the
  customer-first return order (decision #1, #2, #13); transaction-issue
  reports with an admin queue (decision #14); listing edit, resubmit,
  deactivate and delete protection; server-side search, filters, sorting and
  pagination. Each is verified locally (see `feature-inventory.md`), not on
  hosted Supabase.
- Day 4: regression, deployment and smoke test, README, setup and env
  instructions, demo data, screenshots, known limitations.
- Not to be added: online payments, chat, AI recommendations, advanced
  statistics, a new redesign, a mobile app, delivery tracking.
- Wishlist, ratings and notification polish come only after the core flow
  passes. The core flow passed locally on 03 Dec 2026, so this branch
  implements a private wishlist, one rating per participant of a completed
  request, and in-app notifications written by the database.
- Fee automation and advanced dispute handling are pending and must be listed
  clearly as handover limitations.
- Migrations are added, never edited. No destructive reset of a database that
  holds user work. No secrets or passwords in the repository or the PR.
- A visible screen or a demo toast is not "done".

## 3. Old proposals that are not in force

- `docs/listings-schema-draft.md` proposes a schema with extra tables and
  fields. The implemented schema is `supabase/migrations`; the draft is not a
  contract.
- `docs/moderation-contract.md` and `docs/admin-qa-matrix.md` describe roles
  `buyer / seller / admin` and a staging environment. `public.user_roles` still
  has these three values, but only `admin` changes behaviour. The staging
  evidence in `docs/supabase-auth-rls-test-evidence.md` is from 18 Oct 2026 and
  predates the student-eligibility and photo-path migrations.
- The root `README.md` described React Native / Expo, Express and MySQL on a
  `dev` branch and pointed to `docs/requirements/`, which does not exist. It
  has been rewritten; the real build is React + Vite + Supabase (Postgres,
  RLS, Storage, Edge Functions).

## 4. Statements in the product that contradict the implementation

| Statement | Reality |
| --- | --- |
| "Your phone number is shared after you accept a request" (home page, detail page) | Replaced. The public claim is gone. A contact phone number now exists (`profiles.contact_phone`, saved in account settings, Sri Lankan format-validated, **never independently verified**) and is shared only with the two participants of a request from the moment it is sent; the home, detail, safety and privacy pages now say that contact details are shared only with the two participants of a request and are never shown publicly |
| "Reviews after exchange", "Complete and leave a rating" (home page) | Replaced. Ratings now exist for completed requests only; the home page says that both participants can rate once the exchange is completed |
| "Kasun's student profile: ★ 4.9 from 12 reviews, 8 completed campus exchanges" | Removed. The page with invented numbers is gone |
| "This prototype action is ready for backend integration" (toast) | Removed. No button showed it any more; the fallback and the toast were deleted |
| "Account and listing notifications are sent in-app and by email" (Contact page) | Replaced. In-app notifications for request changes exist; no email or push notification is sent, and the page says so |
| "Contact details appear only after a request is accepted" | No longer true by design (03 Dec 2026). `request_contact_details` shares the other participant's full name, account email, saved phone number (never verified) and the listing pickup location **from the moment the request is sent**, only with the two participants; cancelled and declined requests are refused with a clear message; the registration number is never returned. The public pages now say so |

## 5. Open decisions

Each row says what this branch does, and what changes if the team decides
otherwise. The behaviour in the middle column is implemented and verified
locally; nothing in this table is presented to users as an agreed rule.

| # | Decision | What this branch does | Impact if decided differently |
| --- | --- | --- | --- |
| 1 | **The "24-hour" cancellation rule.** No text in the repository or the team plan says what the 24 hours count from (request, acceptance or pickup), who may cancel, or what happens after the window. **Decided on this branch (03 Dec 2026): the window counts from acceptance and is enforced.** | `24h_from_acceptance_before_handover` (`20261203130000_cancellation_window_and_return_order.sql`): a pending request can be withdrawn by the requester at any time; an accepted request can be cancelled by either participant only while `now() < decided_at + 24h` (Colombo time is used only for the displayed deadline, the comparison is instant-based); the first handover confirmation closes cancellation for good (decision #13 Option A); after the window the server refuses with the deadline date. Every cancellation records who cancelled and when, and only the two participants may cancel at all (`20261203110000_request_action_authorization.sql`). The UI hides the button through `canCancelRequest`, which mirrors the server rules. `cancellation_window.test.sql` (45 tests) covers the boundaries: one millisecond before the deadline allowed, exactly at it refused. | The window length, its start or who may cancel changes in `cancel_request`, `canCancelRequest`, the panel copy and the tests. |
| 2 | **Handover and return confirmations.** The plan asks for a "completion/handover status" without defining who confirms. | Each participant records their own confirmation. The status changes only when both have confirmed: handover for every type, and return for rentals. One participant cannot confirm for the other. For a rental the agreed order applies (`20261203130000`): the **customer reports the return first**; the owner's receipt confirmation is refused until the report exists, and is also refused while an issue is open (decision #14). The owner is notified through the normal flow when the customer reports. | If a single confirmation is enough, the second confirmation step is removed; the customer-first order changes in `confirm_return` and the tests. |
| 3 | **Contact details after acceptance.** The plan says contact details appear after acceptance but does not list the fields. **Superseded on this branch (03 Dec 2026): contact details are shared from the moment a request is sent.** | `20261203140000_contact_details_and_pickup.sql`: `request_contact_details` returns the other participant's full name, account email, saved contact phone (optional, Sri Lankan format-validated on save, `phone_verified = false`, never independently verified) and the listing pickup location; cancelled and declined requests are refused with a clear message; outsiders get `42501`; the registration number is never returned. `profiles.contact_phone` is saved in account settings (`set_my_contact_phone`, `ContactPhoneForm`) and cleared by an empty value. | The shared fields, the sharing window or the phone rule change in the RPC, the profile service and the tests. |
| 4 | **Money.** Listing fees, guarantees and overdue penalties have no agreed values. | Prices are informational. The agreed amount is stored with an accepted request (daily price × rental days for rentals). No fee, deposit or penalty is calculated or collected. | A fee or deposit rule needs an agreed formula and a payment decision, which is out of scope. |
| 5 | **Other pending requests when one is accepted** (sell, exchange, donate). | A second acceptance is refused while one accepted request is open. The other requests stay pending until the owner rejects them. | Auto-rejection would be a small change in the accept function. |
| 6 | **Rental returned early.** | A completed (returned) rental releases its dates. A cancelled request releases its dates. | Keeping the dates blocked needs the completed status in the overlap rule. |
| 7 | **Editing a listing after requests exist.** | An owner may edit an own listing; an approved listing returns to review. A request stores the terms at the time it was sent, and acceptance is refused if the price, type, location, title or guarantees changed since then. Accepted requests keep their own agreed terms. | – |
| 8 | **Deleting a listing.** | Deletion is refused when the listing has any request, moderation history, report or rating. Deactivation is the way to remove a listing from the marketplace. | – |
| 9 | **Wishlist, ratings, notifications.** | Implemented after the core flows passed locally: a private wishlist; one rating per participant of a completed request, which cannot be changed or removed; in-app notifications written by the database when a request changes. The public sees only the average score and the number of ratings of a seller, never who rated. | Public reviews with names, rating edits or email notifications need a new decision and a migration. |
| 11 | **Reports.** | A signed-in student reports a published listing with a reason and an optional description; one open report per student and listing. An admin resolves or dismisses it with an optional note; the decision is final. The seller never sees the report. No automatic action is taken against the listing. | Removing a listing automatically on a report needs a decision and a change in the admin functions. |
| 12 | **Overdue rentals.** | Overdue is derived when the request list is read: a handed-over rental whose return day has passed, counted in the Colombo time zone. Nothing is stored, no penalty is calculated and no notification is sent. | A penalty or reminder needs an agreed rule and a scheduled job. |
| 13 | **Cancellation after the first handover confirmation (P2 defect).** Once one participant confirms the handover, the request row satisfies no branch of `requests_completion_fields`, so `cancel_request` failed with a raw constraint violation — and the UI still offered cancellation. **Decided on this branch (03 Dec 2026): Option A — cancellation stops after the first confirmation.** | `20261203130000_cancellation_window_and_return_order.sql` widens `requests_completion_fields` so the row always satisfies a branch, and `cancel_request` refuses after the first handover confirmation with the clear business-rule message "The handover has already started" (no raw constraint errors reach users). `RequestsPanel` hides the button once either confirmation timestamp is set (`canCancelRequest`); the same guard covers `confirm_return` retries, which are idempotent for authorised participants. `cancellation_window.test.sql` (45 tests) covers no / owner-only / requester-only / both confirmations, repeats, rentals and non-rentals. The same migration closes the cancelled-contact and returned-rental rows below. | **Option B** would reopen cancellation until both confirmations, preserving the recorded confirmations and audit history alongside the cancellation: `cancel_request`, `canCancelRequest` and the tests change. |
| 14 | **Transaction issues.** The team plan's Day 3 "cross-role" scope and the handover notes ask for a way to report a problem with a completed or handed-over exchange; no rule defines who may report, what it does to the booking, or who decides. | `20261203120000_request_issues.sql`: either participant reports an issue on a handed-over or completed request (3–1000 chars, one open report per participant per request); reporting never changes the request status and never releases the booking; the other participant sees the report on the request; an open issue blocks the owner's return confirmation until an admin decides; admins list (open/resolved/dismissed/all) and resolve/dismiss with an optional note (≤ 2000 chars); re-deciding a closed report returns its current state and writes nothing. `AdminRequestIssuesQueue` is the admin surface. No notification, penalty, refund or automatic listing action exists. | Penalties, refunds or automatic actions need an agreed rule, a migration and a scheduled or admin-triggered job. |
| 15 | **Rental date semantics.** The plan does not say whether the return day of a booking is still available to the next renter, or how rental days are counted. | Decided on this branch: `rental_days = end_date − start_date` (a pickup on the 5th with a return on the 7th is 2 days), and **the return day of a booking is part of the booking** — the exclusion constraint and `listing_booked_ranges` block every day a booking covers, the request dialog disables those days and refuses a range that crosses one, and a range may start the day after a booking ends. No time-of-day return deadline is invented; dates are whole Colombo days. | A same-day handover between bookings (return day free again) needs the exclusion constraint, `listing_booked_ranges`, the calendar and the overlap tests to change together. |
| 10 | **Git LFS assets.** | Retrieval is **blocked by the sandbox egress allow list**; the exact failures are recorded in `feature-inventory.md` section 8: `git-lfs` is not installed and `apt-get` finds no package (no root), the LFS object hosts and the release-asset host reset TLS connections, the LFS batch API answers but its signed download hrefs point at blocked hosts, and a `codeload` tarball was verified to contain only the pointer files. No artwork was replaced or invented. The images must be fetched with `git lfs pull` from an unrestricted network before the next deploy; until then the production build bundles the 131-byte pointers as the images. | – |
