# Vikka.lk — Authentication System (P0 Goal 1)

**Release scope:** Email + Password authentication only. Google Sign-in is **not** part of this release.
**Hosting:** Cloudflare Pages (project `vikka`). **Auth provider:** Supabase Auth (staging project `vikka-staging`, ref `fywxlfuusftsqbosxdzq`, region ap-south-1).
**Date:** 2026-12-04 · **Branch:** `arena/f88eb94a-vikka` · **Status:** implementation complete; live-email and real-browser checks are listed under *Manual verification* below.

---

## 1. Architecture

```
Browser (React SPA on Cloudflare Pages)
   │  supabase-js (publishable key only — public by design)
   ▼
Supabase Auth (GoTrue)  ──  email confirmation / password recovery links
   │  post-confirmation/recovery redirect back to the SPA origin
   ▼
Postgres (profiles, user_roles)  ──  RLS + triggers enforce everything
```

- **No custom auth backend.** There are no Cloudflare Workers and no self-built
  token handling. Supabase Auth is the single source of identity.
- **Client code:** `frontend/src/lib/supabase.ts` (client),
  `frontend/src/lib/validation.ts` (form validation + friendly error mapping),
  `frontend/src/lib/auth-callback.ts` (email-link callback classification),
  `frontend/src/App.tsx` (`AuthFlow` UI + session bootstrap + route guards).
- **Passwords** are stored only by Supabase Auth (bcrypt in `auth.users`).
  The application never stores, logs or forwards passwords, and never writes
  them to local storage itself (supabase-js manages the session storage).
- **Roles** live in `public.user_roles` and are only ever assigned by the
  database trigger (default `buyer`) or an authorized administrative process.
  The client cannot set a role: `signUp` only sends `data.full_name`, and RLS
  grants no write access to `user_roles` at all.

## 2. Registration flow

1. User opens **Create account** (`#/auth`, mode `register`).
2. Fields: full name, email address, password, confirm password, Terms &
   Privacy checkbox (required). Any valid email is accepted — personal
   (`gmail.com`, …) and campus (`student.cinec.edu`, …) alike. The app
   contains **no student-domain restriction** (removed from the login label
   and placeholder; none exists in validation, handlers, triggers or RLS).
3. Client validation runs first (`validateFullName`, `validateEmailInput`,
   `validatePassword` — minimum 8 characters, `validatePasswordConfirmation`,
   `validateTerms`). Errors are specific and non-enumerating.
4. `supabase.auth.signUp({ email, password, options: { emailRedirectTo: <origin>/, data: { full_name } } })`.
   Double submissions are blocked (busy state + disabled button).
5. Supabase creates the `auth.users` row and the trigger
   `on_auth_user_created_vikka → handle_new_vikka_user()` inserts **exactly
   one** `profiles` row (with `full_name`, truncated to 100 chars) and **one**
   `user_roles` row with role `buyer`. The user is **not** verified at this
   point and receives **no session**.
6. The UI shows the **Check your email** step with the address, a resend
   button and spam-folder guidance.
7. If a session were ever returned (auto-confirm enabled), the app lands the
   user on the dashboard — a defensive path, not the expected one.
8. **Existing accounts:** with confirmation mandatory, Supabase returns a
   *fake success* (empty `identities` list, no session, **no email sent**) for
   an email that already has an account — an enumeration-protection measure.
   The app detects the empty identity list and shows an "account already
   exists" panel with **Log in** / **Reset password** actions instead of a
   confirmation step. Log in / reset remain the only paths for such accounts;
   login errors stay non-enumerating.

## 3. Email verification (mandatory)

- `mailer_autoconfirm = false` — confirmation emails are always sent.
- `mailer_allow_unverified_email_sign_ins = false` — **unverified users
  cannot obtain a session server-side**. The frontend never decides whether
  an email is verified; Supabase does.
- Clicking the link returns to the site origin with one-time credentials in
  the URL. `auth-callback.ts` classifies the callback **before** supabase-js
  consumes it (module import order is deliberate) and reads only the type and
  error codes — never the tokens.
- Successful confirmation: session established → user lands on the dashboard
  with the toast "Email confirmed. Welcome to Vikka!".
- Expired link (`otp_expired`), used/invalid link (`access_denied`) or unknown
  error: friendly message + routed to the login page.
- Repeated verification attempts are rejected by Supabase (single-use token);
  the app shows the invalid/used-link message.
- **Resend:** `supabase.auth.resend({ type: "signup", email })` from the
  confirmation step or the login page (shown when Supabase answers
  `email_not_confirmed`). Supabase rate-limits sends; the app maps that error
  to "Too many email requests…".
- **Email delivery status:** the staging project uses Supabase's **built-in
  mailer** (no custom SMTP configured). It works, but it is rate-limited and
  not intended for production volume. See §10 for the exact SMTP setup needed
  before real launch. **Real inbox delivery has not been verified by the
  implementation agent — see *Manual verification*.**

## 4. Login flow

1. Email + password form (label "Email address", placeholder
   `name@example.com` — no student-domain wording remains).
2. Client validation, then `signInWithPassword`. Busy/disabled state prevents
   repeated accidental submissions.
3. Outcomes, all with clear messages:
   - **Success** → session restored by supabase-js → dashboard.
   - **Wrong credentials** → "Incorrect email or password…" (identical for
     unknown emails and wrong passwords — no account enumeration).
   - **Unverified account** → actionable message + **Resend confirmation
     email** button.
   - **Suspended/banned account** → "This account is suspended…" mapping.
   - **Rate limited** → wait-and-retry message.
4. Logged-in users who open `#/auth` are redirected to the dashboard
   (except mid password-recovery), so they never needlessly see the login page.

## 5. Forgot password / reset password

- **Forgot:** enter email → `resetPasswordForEmail(email, { redirectTo: <origin>/ })`
  → always the neutral panel "If the address matches an active account, a
  password reset link has been sent." (existence is never revealed).
  Send failures (rate limits, network) are messaged separately.
- **Recovery link:** supabase-js exchanges/validates it and fires
  `PASSWORD_RECOVERY`; the app shows the **Choose a new password** form. The
  callback type is additionally captured at module load so the form still
  opens if the event races the React subscription.
- **Reset:** the form requires a live recovery session (`getSession()`),
  validates the new password (≥ 8 chars) and confirmation, then calls
  `supabase.auth.updateUser({ password })`. On success the session is signed
  out, the user is returned to the login page with the email prefilled and a
  confirmation notice. Without a session the change is refused ("This reset
  session has expired…"). Expired/invalid links are caught by the callback
  classifier and messaged on load.
- No custom password storage exists anywhere in the codebase.

## 6. Logout and session management

- Logout: `supabase.auth.signOut()` (global scope) → state cleared →
  redirect to the public home page → protected routes blocked.
- **Persistence/refresh:** supabase-js stores the session and restores it on
  reload; `getSession()` on startup re-validates with the server.
- **Expiry/invalid sessions:** the access token refreshes automatically; when
  refresh fails the client emits `SIGNED_OUT`, state clears and guards apply.
- **Account switching:** signing in as another user replaces the session and
  all UI state (name, email, admin flag) via the single `onAuthStateChange`
  subscription, which is created once and unsubscribed on unmount (no
  duplicate subscriptions).
- **Cross-tab:** supabase-js broadcasts auth events (storage events), so
  logging out or switching accounts in one tab updates the others.
- Stale data: account name/email always come from the live session object,
  never from cached state after sign-out.

## 7. Route protection (UI layer)

Guards in `App.tsx` (after `authReady`, i.e. after the server-validated
session check):

| Route | Requirement |
|---|---|
| `#/dashboard`, `#/post` | Valid session, else redirect to login with "Please log in to continue." |
| `#/admin` | Valid session **and** `role = admin` (read from `user_roles` via RLS). Buyers see an "Administrator permissions required" panel; guests are redirected to login. |
| `#/auth` | Redirected to dashboard when already logged in — except password-recovery mode. |

**These guards are UX only.** Real enforcement is server-side: Supabase
sessions (JWTs) + Row Level Security + column grants + `SECURITY DEFINER`
functions with role checks (§9). A buyer bypassing the frontend still cannot
read/write protected data.

## 8. Database objects (staging `vikka-staging`)

Migrations live in `supabase/migrations/` (this branch carries the auth-relevant
ones; the staging database additionally contains migrations applied from the
unmerged PR #16/#17 branches — see *Known limitations*).

- `public.profiles(id → auth.users, full_name, registration_no UNIQUE, created_at)`
- `public.user_roles(user_id → auth.users PK, role CHECK IN (buyer, seller, admin) DEFAULT 'buyer', created_at)`
- Trigger `on_auth_user_created_vikka` → `handle_new_vikka_user()`
  (`SECURITY DEFINER`, `search_path = ''`): inserts one profile (full_name
  from signup metadata, trimmed, ≤ 100 chars) and one `buyer` role row.
- `public.admin_approve_listing(uuid)` (`SECURITY DEFINER`): raises
  `42501 'Only admins can approve listings'` unless the caller's `user_roles`
  row is `admin`.

**No migration was added or changed by this task.** The existing schema and
trigger already satisfy every Phase 7 requirement (verified live — §12).

## 9. RLS policies and grants (verified live on staging)

`profiles`:
- `profile_read_own` — SELECT own row only.
- `profile_update_name_own` — UPDATE own row only, and the table grant is
  `UPDATE (full_name)` **only** → `registration_no` and `id` cannot be changed
  by users. No INSERT/UPDATE/DELETE policies or grants exist for other users.

`user_roles`:
- `role_read_own` — SELECT own row only.
- **No write access at all** for `anon`/`authenticated` (revoked in the
  original migration). Role changes require trusted administrative SQL —
  self-promotion is impossible from the client.

Negative tests actually executed against staging on 2026-12-04 (each in a
rolled-back transaction as the implicated role — results in §12):

| # | Actor | Attempt | Result |
|---|---|---|---|
| 1 | anon | SELECT profiles | **Denied** — `42501 permission denied for table profiles` |
| 2 | anon | SELECT user_roles | **Denied** — permission denied |
| 3 | buyer A | SELECT own profile / own role | Allowed — exactly 1 row each |
| 4 | buyer A | SELECT buyer B's profile / role | **0 rows** |
| 5 | buyer A | UPDATE own role → admin | **Denied** — permission denied |
| 6 | buyer A | INSERT admin role row | **Denied** — permission denied |
| 7 | buyer A | UPDATE buyer B's profile | **0 rows affected** (RLS filter) |
| 8 | buyer A | UPDATE own registration_no | **Denied** — column grant is full_name only |
| 9 | buyer A | `admin_approve_listing(<pending listing>)` | **Denied** — `42501 Only admins can approve listings` |
| 10 | anon | `admin_approve_listing(...)` | **Denied** — permission denied for function |
| 11 | anon | INSERT listing | **Denied** — permission denied |
| 12 | buyer A | INSERT listing with seller_id = buyer B | **Denied** — "You can only create listings for…" |

## 10. Supabase Auth configuration (staging) — verified via API 2026-12-04

| Setting | Value | Status |
|---|---|---|
| Email provider | enabled | ✅ verified |
| Email confirmation (`mailer_autoconfirm`) | **off** (confirmation required) | ✅ verified |
| Unverified sign-ins (`mailer_allow_unverified_email_sign_ins`) | **disallowed** | ✅ verified |
| Signup (`disable_signup`) | enabled | ✅ verified |
| Phone auth | disabled | ✅ verified |
| Google / all OAuth providers | **disabled** (Google included) | ✅ verified |
| Site URL | `https://arena-f88eb94a-vikka.vikka.pages.dev` (set by this task) | ✅ updated |
| Redirect allow list | includes the staging preview, the sandbox preview origin and localhost variants (all previous entries kept) | ✅ updated |
| JWT expiry | 3600 s | ✅ verified |
| Refresh-token rotation | on, reuse interval 10 s | ✅ verified |
| Password minimum length | 6 (server) — the app enforces 8 | ⚠️ see below |
| SMTP (custom) | **not configured** — built-in mailer in use | ⚠️ see below |
| Confirmation/recovery email templates | Supabase defaults present (subjects + HTML bodies) | ✅ verified |
| `rate_limit_email_sent` | was 2/h; now unset (default applies) after the config update | ⚠️ monitor |

**Manual dashboard items (cannot/should not be done from this environment):**

1. **Custom SMTP (required before production launch).** Dashboard →
   Project Settings → Auth → SMTP Settings. Set a sender (e.g. through
   Resend/Postmark/Mailgun/SendGrid): host, port 587, user, password, sender
   name/email. The built-in mailer is heavily rate-limited and unsuitable for
   real users. *No SMTP credentials were requested, stored or committed by
   this task.*
2. **Password policy (optional hardening).** Dashboard → Auth → Providers →
   Email: raise minimum length to 8 and/or enable required characters
   (letter+number). The API used here cannot change password policy; the app
   already enforces ≥ 8 client-side, so this is defense-in-depth only.
3. **Rate limits (optional).** If the built-in mailer is kept temporarily,
   verify Authentication → Rate Limits → "Email sent" is not set lower than
   needed for signup+resend testing.
4. **HIBP (optional).** Enable "HaveIBeenPwned" password checks in the same
   screen for stronger signup passwords.

## 11. Cloudflare Pages configuration

- Project: `vikka`, connected to `Dassa3x/Vikka` (GitHub). Branch pushes
  deploy automatically: production branch → production domain; any other
  branch → preview deployment at
  `https://<branch-slug>.vikka.pages.dev` (this release:
  `https://arena-f88eb94a-vikka.vikka.pages.dev`).
- Build (from the repo layout): install + `npm run build` inside `frontend/`,
  output directory `frontend/dist`. The previous branch previews deployed
  with the same layout and working Supabase connection, which is the evidence
  that the build command, output directory and environment variables are
  correctly configured in the dashboard.
- **Environment variables (both Production and Preview scopes must contain
  them; Preview was verified working by the deployed preview rendering with
  a live Supabase connection):**

  | Name | Value |
  |---|---|
  | `VITE_SUPABASE_URL` | `https://fywxlfuusftsqbosxdzq.supabase.co` |
  | `VITE_SUPABASE_PUBLISHABLE_KEY` | the project's publishable key (`sb_publishable_…`) |

- **Never** set `VITE_SUPABASE_SERVICE_ROLE_KEY`, `sb_secret_…` keys, DB
  passwords or SMTP passwords as `VITE_*` variables — every `VITE_*` value is
  embedded in the public bundle. The production build was scanned: only the
  URL and the publishable key appear (the publishable key is public by
  design). No secrets are committed to the repository (`.env*` is gitignored;
  `frontend/.env.local` is used for local dev only).
- Production was **not** touched. PR #17 was **not** merged. DNS/domains
  unchanged.
- **Manual verification (dashboard read-only):** confirm the build command,
  output directory and the two `VITE_*` variables exist for the *Preview*
  environment, and that the production branch/production environment are
  untouched. (Dashboard access is not available from this environment.)

## 12. Testing

### Automated (run in `frontend/`)

```bash
npm install        # once
npm test           # vitest run — 84 tests
npm run typecheck  # tsc --noEmit
npm run build      # production build
```

- `src/lib/validation.test.ts` — 37 tests: email format (personal + campus
  accepted, malformed rejected), name, password rules, terms, and every
  friendly-error mapping incl. non-enumeration of login failures.
- `src/lib/auth-callback.test.ts` — 15 tests: recovery/confirmation/
  email-change/PKCE-code/expired/invalid URL forms, app-hash routing not
  misdetected, query-over-hash precedence, malformed input.
- `src/App.auth.test.tsx` — 32 component tests: all five auth panels; valid
  registration (personal **and** campus email); duplicate registration;
  password/confirmation/terms validation; no API call on invalid input;
  double-submit prevention; loading/disabled states; resend flows; neutral
  forgot-password copy; reset with and without a recovery session; login
  success/failure/unverified; no Google UI in any mode; no "Student email"
  wording; "Campus verification – Coming soon" present.
- **Result: 84 passed / 0 failed / 0 skipped** (3 files). TypeScript: clean.
  Production build: OK.

### Database security tests (executed against staging, rolled back)

All 13 negative/positive checks in §9 passed, plus the signup-trigger test:
a rolled-back insert into `auth.users` produced exactly one profile (name
stored, >100 chars truncated to 100) and one `buyer` role for both a personal
and a campus address. No test rows persist.

### Existing-data preservation (TEST H)

Fingerprints (md5) taken **before** any change on 2026-12-04 and re-checked
after all work: `users 11 / profiles 11 / user_roles 11 (2 admin, 9 buyer) /
listings 8` — values recorded in the final report. The task performed no
writes to existing rows; the only staging changes were the Auth **config**
(site URL + redirect allow list) described in §10/§11.

### Manual browser tests (staging preview URL)

Run against `https://arena-f88eb94a-vikka.vikka.pages.dev` (or the sandbox
live preview). Scripts for TEST A–I from the task are in the final report.
Tests that require a real inbox (A/B/E email steps) are **BLOCKED** for the
implementation agent: no mailbox access exists in this environment. They
must be executed by a human with access to a test inbox.

## 13. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| App throws "Supabase environment variables are missing" | `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` not set at **build** time | Set them in Cloudflare Pages (Preview + Production scopes) or `frontend/.env.local` for dev; rebuild |
| Confirmation/reset link lands on the wrong site or errors "redirect_not_allowed" | Origin not in the Supabase allow list | Add the exact origin (scheme + host, with and without trailing `/`) in Supabase → Auth → URL Configuration |
| "Too many email requests" | Built-in mailer rate limit | Wait, or configure custom SMTP (§10) |
| Login says "not confirmed" | Email confirmation mandatory | Use the resend button; check spam folder |
| Dashboard flashes then redirects to login | Route guard after session restore failed | Normal when the session expired; log in again |
| Admin page shows "Administrator permissions required" | Role is not `admin` | Correct behavior for buyers. Grant admin only via trusted SQL: `update public.user_roles set role='admin' where user_id='<uuid>';` executed by a project owner |
| `npm test` fails after dependency changes | Stale install | `rm -rf node_modules package-lock.json && npm install` |

## 14. Deployment

1. `npm test && npm run typecheck && npm run build` in `frontend/` — all must pass.
2. Review `git diff`; confirm no `.env*`, keys or secrets are staged.
3. Commit and push the working branch: `git push origin <branch>`.
4. Cloudflare Pages builds the branch automatically → preview URL
   `https://<branch-slug>.vikka.pages.dev`. Verify the page loads and the
   login/register UI renders (a blank page usually means missing env vars).
5. If the preview origin changed, add it to the Supabase redirect allow list
   (and optionally site URL) — §10/§11.
6. **Never** deploy to production or merge PR #17 without the owner's
   explicit approval.

## 15. Known limitations

1. **Built-in mailer** on staging: rate-limited, generic sender, deliverability
   not guaranteed. Custom SMTP is required before real users (§10).
2. **Real email delivery is unverified** by the agent (no mailbox access).
   The flow is implemented and unit-tested; a human must complete TEST A/B/E.
3. **Campus verification is deferred** — UI shows "Coming soon". The dormant
   `is_student_email` / eligibility functions on staging belong to the
   unmerged PR #17 marketplace work; they are not referenced by any policy,
   trigger or constraint and do not affect registration.
4. **Schema drift:** the staging database contains migrations from the
   unmerged PR #16/#17 branches (36 applied) while this branch's
   `supabase/migrations/` folder carries the auth-relevant subset. Merging
   PR #17 will reconcile the folders. Until then, do not run
   `supabase db push` from this branch against staging expecting parity.
5. **Server password minimum is 6** (config API cannot change it); the app
   enforces 8. Optional hardening in §10.
6. The admin portal and several dashboard sections remain **prototype demo
   content** (static data). Their security relevance is that real data access
   is RLS-gated; replacing demo content is separate backlog work.
7. Single-page hash routing: deep links work (`#/auth`, `#/dashboard`), but
   email links always redirect to the site origin and are processed on load.