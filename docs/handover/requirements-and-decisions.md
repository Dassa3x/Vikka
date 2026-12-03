# Agreed requirements, old proposals and open decisions

## 1. Where the requirements come from

| Source | Date | Standing |
| --- | --- | --- |
| Team delivery plan `Vikka_Team_Tasks_02_Dec_2026.pdf` (Day 1–4, planning basis `5e066fb`) | 02 Dec 2026 | Agreed team decisions |
| Product owner instructions for this branch (handover scope, priorities, testing and security rules) | 03 Dec 2026 | Agreed, latest |
| `docs/day1/*.md` (photo path contract, email change, hosted checklist, test evidence) | 02–03 Dec 2026 | Agreed contracts of the Day 1 work |
| `docs/listings-schema-draft.md`, `docs/moderation-contract.md`, `docs/admin-qa-matrix.md`, `docs/supabase-auth-rls-test-evidence.md` | Oct 2026 | Old drafts and staging notes, **not** requirements |
| Root `README.md` | – | Outdated; describes a stack that is not in this repository |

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
  stored with the request; contact details shared with the two participants
  after acceptance; listing edit, resubmit, deactivate and delete protection;
  server-side search, filters, sorting and pagination. Each is verified
  locally (see `feature-inventory.md`), not on hosted Supabase.
- Day 4: regression, deployment and smoke test, README, setup and env
  instructions, demo data, screenshots, known limitations.
- Not to be added: online payments, chat, AI recommendations, advanced
  statistics, a new redesign, a mobile app, delivery tracking.
- Wishlist, ratings and notification polish come only after the core flow
  passes.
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
- The root `README.md` describes React Native / Expo, Express and MySQL on a
  `dev` branch and points to `docs/requirements/`, which does not exist. The
  real build is React + Vite + Supabase (Postgres, RLS, Storage, Edge
  Functions).

## 4. Statements in the product that contradict the implementation

| Statement | Reality |
| --- | --- |
| "Your phone number is shared after you accept a request" (home page, detail page) | Removed. No phone number exists anywhere in the schema; the pages now say that the name and account email are shared after acceptance |
| "Reviews after exchange", "Complete and leave a rating" (home page) | Replaced. No ratings exist; the home page says that ratings are not available yet and the fourth step is the handover confirmation |
| "Kasun's student profile: ★ 4.9 from 12 reviews, 8 completed campus exchanges" | Removed. The page with invented numbers is gone |
| "This prototype action is ready for backend integration" (toast) | Removed. No button showed it any more; the fallback and the toast were deleted |
| "Account and listing notifications are sent in-app and by email" (Contact page) | Replaced. No notifications exist; the page says so |
| "Contact details appear only after a request is accepted" | True. `request_contact_details` returns the other participant's full name and account email only after acceptance, and only to the two participants |

## 5. Open decisions

Each row says what this branch does, and what changes if the team decides
otherwise. The behaviour in the middle column is implemented and verified
locally; nothing in this table is presented to users as an agreed rule.

| # | Decision | What this branch does | Impact if decided differently |
| --- | --- | --- | --- |
| 1 | **The "24-hour" cancellation rule.** No text in the repository or the team plan says what the 24 hours count from (request, acceptance or pickup), who may cancel, or what happens after the window. | The window is **not** enforced. A requester can cancel while the request is pending; either participant can cancel an accepted request until the handover is confirmed. Every cancellation records who cancelled and when. The UI says that the cancellation rules are pending confirmation. | Only the cancellation function and its tests change. |
| 2 | **Handover and return confirmations.** The plan asks for a "completion/handover status" without defining who confirms. | Each participant records their own confirmation. The status changes only when both have confirmed: handover for every type, and return for rentals. One participant cannot confirm for the other. | If a single confirmation is enough, the second confirmation step is removed. |
| 3 | **Contact details after acceptance.** The plan says contact details appear after acceptance but does not list the fields. No phone number exists in the schema. | The two participants see each other's full name and account email after acceptance, and nothing before. The registration number is never shared. No phone number is collected. | Adding a phone number needs a new profile field, a new privacy rule and a migration. |
| 4 | **Money.** Listing fees, guarantees and overdue penalties have no agreed values. | Prices are informational. The agreed amount is stored with an accepted request (daily price × rental days for rentals). No fee, deposit or penalty is calculated or collected. | A fee or deposit rule needs an agreed formula and a payment decision, which is out of scope. |
| 5 | **Other pending requests when one is accepted** (sell, exchange, donate). | A second acceptance is refused while one accepted request is open. The other requests stay pending until the owner rejects them. | Auto-rejection would be a small change in the accept function. |
| 6 | **Rental returned early.** | A completed (returned) rental releases its dates. A cancelled request releases its dates. | Keeping the dates blocked needs the completed status in the overlap rule. |
| 7 | **Editing a listing after requests exist.** | An owner may edit an own listing; an approved listing returns to review. A request stores the terms at the time it was sent, and acceptance is refused if the price, type, location, title or guarantees changed since then. Accepted requests keep their own agreed terms. | – |
| 8 | **Deleting a listing.** | Deletion is refused when the listing has any request or moderation history. Deactivation is the way to remove a listing from the marketplace. | – |
| 9 | **Wishlist, ratings, notifications.** | Only after the core flows pass locally (team plan). | – |
| 10 | **Git LFS assets.** | `git lfs pull` was not run in this checkout, so the pointer files were not replaced and the real images were not checked. | – |
