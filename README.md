# Vikka.lk

**Smart Reuse, Resale & Rental Marketplace for University Students**

Vikka.lk is a web marketplace where students of CINEC can **sell, rent, exchange and donate** things they no longer use. It gives students affordable access to books, electronics, formal wear, cameras and project equipment, and encourages reuse instead of the "buy, use, throw away" habit.

> **Status (03 Dec 2026):** the marketplace is built and verified on a local Supabase-compatible server. It has **not** been verified on hosted Supabase and has **not** been deployed to production. See [Verification status](#verification-status).

---

## What exists today

| Area | What a student can do |
| --- | --- |
| Accounts | Register with a `student.cinec.edu` address, log in, reset the password, save the CINEC registration number once |
| Listings | Create a listing with up to 3 photos, edit it, resubmit it, deactivate it, delete it while it has no history |
| Moderation | An admin approves or rejects every listing with a reason; every decision is in the audit log |
| Discovery | Search, filter by type, category, price, condition, sort, and page through the results; the filters are in the URL |
| Requests | Send a request, accept or decline it, cancel it, confirm the handover and the return, see the other person's name and account email after acceptance |
| Rentals | Booked dates are protected from overlapping requests, even when two accepts arrive at the same moment; an overdue rental is flagged |
| Trust | Report a listing, rate the other participant after a completed exchange, save listings to a private wishlist, read in-app notifications |
| Admin | Pending queue, audit log, report queue |

What does **not** exist yet: online payments, delivery, chat, maps, email or push notifications, and changing the account email from inside the app. `docs/handover/feature-inventory.md` is the full inventory.

## Technology

| Area | Technology |
| --- | --- |
| Front end | React 19, TypeScript, Vite |
| Database and rules | Supabase (PostgreSQL): tables, row-level security, security-definer functions, triggers |
| Authentication | Supabase Auth (email and password) |
| Photos | Supabase Storage, private bucket `listing-review`, short-lived signed URLs from the Edge Function `listing-photo-urls` |
| Local test server | `tools/local-supabase`: PGlite with the real migrations, a PostgREST and Auth stand-in |
| Tests | pgTAP-style SQL tests, Vitest, Playwright |

The rules live in the database, not in the browser. The front end never chooses the owner of a listing, the requester of a request, the rater of a rating or the recipient of a notification; the database derives each of them from the signed-in user.

## Project layout

```
frontend/                 React application
  src/App.tsx             every screen and the hash router
  src/services/           one module per area; every call returns { data, error }
  src/components/         dialogs and panels
  tests/                  integration tests against the local server
  tests/e2e/              browser run of the acceptance path
supabase/
  migrations/             schema, row-level security, functions, triggers
  tests/                  SQL tests, one file per migration area
  functions/              Edge Function that signs photo URLs
tools/local-supabase/     local Supabase-compatible server and test runners
docs/                     contracts, handover material, test evidence
```

## Run it locally

Requirements: Node.js 22 or later.

```bash
# 1. the local database, API and auth, with test users and demo listings
cd tools/local-supabase
npm install
npm start -- --seed --demo --auto-confirm
```

The server prints a URL, the publishable key and a fresh password for each test identity.

```bash
# 2. the front end, in a second terminal
cd frontend
npm install
cp .env.example .env
# set VITE_SUPABASE_URL to the URL the server printed (for example http://127.0.0.1:54321)
# and VITE_SUPABASE_PUBLISHABLE_KEY to the publishable key
npm run dev
```

The local server is for development and testing only. It is not a production backend and must never hold real user data.

## Tests

| What | Command | Run from |
| --- | --- | --- |
| SQL tests (schema, row-level security, functions) | `npx tsx src/run-sql-tests.ts` | `tools/local-supabase` |
| Smoke test of the local API | `npx tsx src/smoke.ts` | `tools/local-supabase` |
| Concurrent accepts on real PostgreSQL | `npm run test:concurrency` | `tools/local-supabase` |
| Type check | `npm run typecheck` | `frontend` |
| Unit and integration tests | `npm test` | `frontend` |
| Production build | `npm run build` | `frontend` |
| Browser run | `npm run test:e2e` | `frontend` |

The browser run needs the local server and the dev server running, and the test passwords in `E2E_SELLER_A_PASSWORD`, `E2E_USER_B_PASSWORD` and `E2E_ADMIN_PASSWORD`. `tools/local-supabase/README.md` describes the local server in detail.

## Verification status

| Check | Result on 03 Dec 2026 |
| --- | --- |
| SQL tests | 604 passed, 0 failed (23 files, 28 migrations) |
| Smoke test | 134 passed, 0 failed |
| Concurrent accepts on PostgreSQL 17 | passed (exit code 0) |
| Front-end type check | passed |
| Front-end unit and integration tests | 178 passed, 0 failed |
| Production build | passed |
| Browser run | 59 passed, 0 failed |
| Hosted Supabase | **not run**: the project is paused |

Every result above comes from the local server. The same migrations and functions are meant for hosted Supabase, but nothing has been run there; `docs/day1/hosted-verification-checklist.md` lists what to check first.

## Handover

- `docs/handover/feature-inventory.md`: what is implemented, partial, missing or unverified.
- `docs/handover/requirements-and-decisions.md`: the decisions the team still has to make.
- `docs/day1/`: photo path contract, email change, hosted verification checklist, test evidence.

## Aim and objectives

To design and develop a secure, user-friendly marketplace for university students that improves affordable access to products, builds trust between users, and promotes reuse and the circular economy.

- **Requirements analysis:** collect and document functional and non-functional requirements from students and other stakeholders.
- **System design:** design the architecture, database, API and UI.
- **Marketplace features:** let students list, find and manage items to sell, rent, exchange or donate.
- **Rental management:** availability dates, booking requests and protection against double bookings.
- **Trust and safety:** ratings, reports and basic admin management.
