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

`npm run test:sql` accepts a filter, for example `npm run test:sql -- day1`.

Options for `npm start`:

| Option | Default | Meaning |
| --- | --- | --- |
| `--port` | `54321` | Port to listen on |
| `--host` | `0.0.0.0` | Interface to bind |
| `--base-path` | none | Prefix for every route, for example `/sb` behind the Vite proxy |
| `--data-dir` | memory | Directory for a persistent database and its photos |
| `--auto-confirm` | off | Treat new sign-ups as confirmed |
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

## Differences from the hosted platform

- PGlite 0.6.1 is PostgreSQL 19, while `supabase/config.toml` targets 17.
- There is no pgTAP extension. `src/pgtap-shim.sql` provides the functions the
  tests in `supabase/tests` use.
- Tokens are signed with a local key. The publishable key is
  `local-publishable-key` and the service key is `local-service-role-key`;
  neither is a real credential.
- The photo-link function runs the same handler as
  `supabase/functions/_shared/listing-photo-urls.ts`, but through Node. The Deno
  entry point `supabase/functions/listing-photo-urls/index.ts` was not executed
  here because Deno is not installed in the sandbox.
- Email is captured in memory and returned by `startLocalSupabase`; nothing is
  sent.
- A requested email change (`PUT /auth/v1/user` with a new address) is recorded
  as pending and only applied when the link in the captured mail is opened,
  like the hosted project with "Secure email change" on. Until then the account
  keeps its old address, which is what the eligibility rule reads.
