# Local Supabase-compatible test server

Development and testing only. It applies the repository's real migrations to
an in-process PostgreSQL (PGlite) and answers the Auth, REST, Storage and Edge
Function endpoints that the frontend uses, with the same roles (`anon`,
`authenticated`, `service_role`) and row-level security as the hosted project.

It exists because the sandbox and some developer machines have no Docker, so
`supabase start` and `supabase db reset` cannot run. It is not a replacement
for running the migrations against the hosted project.

## Commands

Run from this directory:

    npm install
    npm start -- [options]     # the server
    npm run test:sql           # every file in supabase/tests
    npx tsx src/smoke.ts       # HTTP run through supabase-js
    npm run test:concurrency   # real PostgreSQL, simultaneous accepts

`npm run test:sql` accepts a filter, for example `npm run test:sql -- day1`.

Options for `npm start`:

| Option | Default | Meaning |
| --- | --- | --- |
| `--port` | `54321` | Port to listen on |
| `--host` | `0.0.0.0` | Interface to bind |
| `--base-path` | none | Prefix for every route, for example `/sb` behind the Vite proxy |
| `--data-dir` | memory | Directory for a persistent database and its photos |
| `--auto-confirm` | off | Treat new sign-ups as confirmed |
| `--single-confirm-changes` | off | Confirm an email change with the link sent to the new address only, like a project with "Secure email change" off |
| `--seed` | off | Create the four test identities |
| `--demo` | off | Add sample listings: 2 approved, 1 pending, 1 rejected |

`--seed` prints a password for each identity. The passwords are generated on
every start and are never written to the repository.

The seeded identities follow the student-eligibility rule of migration
`20261203091000_student_eligibility.sql`: Seller A, User B and Seller B are
confirmed `student.cinec.edu` accounts that save a registration number through
`public.set_my_registration_no`, and the admin is `admin@local.test`, allowed
through the admin role.

With `--data-dir` the database records which migrations it has applied, so the
server can be stopped and started again on the same directory.

## Using it from the frontend

Point the frontend at the server in `frontend/.env.local`:

    VITE_SUPABASE_URL=http://127.0.0.1:54321
    VITE_SUPABASE_PUBLISHABLE_KEY=local-publishable-key

Or start the server with `--base-path /sb` and set `VITE_SUPABASE_URL=/sb`.
The Vite dev and preview servers proxy `/sb` to `127.0.0.1:54321`, so the
browser only talks to the frontend's own origin.

## Concurrency test

`npm run test:concurrency` starts a real PostgreSQL 17 server with
`embedded-postgres`, applies `src/shims.sql` and every migration, and lets
eight independent connections accept overlapping rental requests at the same
moment. It checks that exactly one accept succeeds and that the others are
refused with "Those rental dates are already booked", for five rounds and for a
sale. A control round drops the exclusion constraint and accepts without the
lock to show that the same race then stores overlapping rentals.

The first run downloads the PostgreSQL binaries into `node_modules`; later runs
use them. The server listens on a random port on `127.0.0.1` with a password
generated for the run and is removed afterwards.

## Differences from the hosted platform

- PGlite 0.6.1 is PostgreSQL 19, while `supabase/config.toml` targets 17. The
  concurrency test runs the migrations on PostgreSQL 17.12.
- PGlite has one connection and answers requests one after the other, so it
  cannot show what happens when two requests overlap in time; the concurrency
  test covers that on real PostgreSQL.
- There is no pgTAP extension. `src/pgtap-shim.sql` provides the functions the
  tests in `supabase/tests` use.
- Tokens are signed with a local key. The publishable key is
  `local-publishable-key` and the service key is `local-service-role-key`;
  neither is a real credential.
- `storage.foldername(name)` returns the folders of a key without the file
  name and `storage.filename(name)` the last element, like the hosted Storage
  schema. A policy that counts the file name as a folder matches nothing on a
  hosted project; `supabase/tests/storage_policy_folder_depth.test.sql` pins
  this.
- The photo-link function runs the same handler as
  `supabase/functions/_shared/listing-photo-urls.ts`, but through Node. The Deno
  entry point `supabase/functions/listing-photo-urls/index.ts` was not executed
  here because Deno is not installed in the sandbox.
- Email is captured in memory and returned by `startLocalSupabase`; nothing is
  sent.
- A requested email change (`PUT /auth/v1/user` with a new address) is recorded
  as pending and only applied when the links in the captured mail are opened,
  like the hosted project with "Secure email change" on. One link goes to the
  current address and one to the new address. The first link opened is answered
  with "Confirmation link accepted. Please proceed to confirm link sent to the
  other email" and changes nothing; the second one applies the change. A new
  request makes the earlier links stop working. Until the change is confirmed
  the account keeps its old address, which is what the eligibility rule reads.
  `--single-confirm-changes` switches to a single link.
- The links do not expire, the rate limits of the hosted project are not
  applied (unless `emailRateLimit` is set in code) and the redirect allow list
  is not checked.

## Current integrated schema

`npm run test:sql` applies the full current migration chain, loads
`supabase/tests/request-test-helpers.sql` (test-only, SECURITY INVOKER), and runs
all `*.test.sql` files. When running the SQL files with a different test runner,
load that helper file into the disposable test database first. Never install
these helpers into staging/production.

The current contract is confirmed-email marketplace access, acceptance-only
contact disclosure and rental-v2 consent. Historical student-only expectations
have been replaced accordingly. `src/smoke.ts`, `src/seed.ts` and
`src/concurrency-test.ts` still contain older registration/consent assumptions;
their old reported results do not validate the integrated schema. They need
porting before use. The current validated entry point is `npm run test:sql`.

Migration filenames have been reconciled with staging versions. If reusing a
persistent **local test** `.data` directory created before the rename, use a
fresh test directory rather than replaying renamed migrations over it. Do not
modify hosted migration history based on this local harness.
