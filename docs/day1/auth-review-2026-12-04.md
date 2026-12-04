# Authentication review and release recommendation (04 Dec 2026)

**Status:** decision requested. No code, Supabase setting or deployment was
changed for this review.

**Recommendation: Option 3 — both methods — with Google switched on first.**
Details and the fallback (if you will not buy a domain) are at the end.

---

## 1. What exists today

Branch `arena/fca991e7-vikka` @ `f5ccdba`. Staging project
`fywxlfuusftsqbosxdzq`. Production untouched, PR #17 open and unmerged.

### In the code (implemented, tested by vitest/SQL, **not** walked in a browser on staging)

| Flow | Where | Evidence |
| --- | --- | --- |
| Sign-up with email + password | `App.tsx` → `supabase.auth.signUp()`, `emailRedirectTo = origin + "/"` | 231 frontend tests pass; 900 SQL assertions pass |
| "Check your email" step | `App.tsx` step 2 panel | unit-tested copy |
| Login (password) | `signInWithPassword()`, error surfaced verbatim | unit-tested |
| Logout | `signOut()` in the shell and in the password-reset screen | unit-tested |
| Password reset (request) | `resetPasswordForEmail()` with `redirectTo` | unit-tested |
| Password reset (set a new one) | recovery session → `updateUser({ password })` → forced `signOut()` | unit-tested |
| Account state / gating | `my_marketplace_eligibility()`; only "email confirmed" gates writes | 30 SQL assertions in `public_marketplace.test.sql` |

### In the staging configuration (queried just now)

| Setting | Value | Meaning |
| --- | --- | --- |
| `external_email_enabled` | `true` | email + password is on |
| `disable_signup` | `false` | public sign-up is open (changed in the last task) |
| `mailer_autoconfirm` | `false` | **email confirmation is required** |
| `mailer_allow_unverified_email_sign_ins` | `false` | an unconfirmed account cannot sign in |
| `smtp_host` / `smtp_user` / `smtp_admin_email` | all `null` | **no mail server configured** |
| `site_url` | `https://arena-9153f600-vikka.vikka.pages.dev` | redirect target — currently a *stale* build |
| `uri_allow_list` | pages.dev, the sandbox preview, localhost | |
| `external_google_enabled` | `false` | **Google sign-in is off** |
| `external_google_client_id` / `secret` | `null` | no Google client exists |
| every other provider | `false` | |
| `mailer_secure_email_change_enabled` | `true` | |
| `password_min_length` | `6` (Supabase default; the app enforces 8) | |

### Accounts on staging

| Account | Identity | Password set | Role | Content |
| --- | --- | --- | --- | --- |
| `hirumalsha21@gmail.com` | email | **no** | buyer | 0 listings |
| `dasunthenura44@gmail.com` | email | yes | buyer | 0 listings |
| `admin.a@vikka.test` | email | yes | **admin** | 0 |
| `demo.admin@vikka.test` | email | no | **admin** | 0 |
| `demo.seller@vikka.test` | email | no | buyer | 3 listings |
| `demo.buyer@vikka.test` | email | no | buyer | 0 |
| `seller.test@student.cinec.edu` | *(no identity row)* | no | buyer | 5 listings |
| `buyer.test@…`, `student3.test@…` | *(no identity row)* | no | buyer | 4 + 3 requests |
| `buyer.a@`, `buyer.b@vikka.test` | email | yes | buyer | 0 |

Total: 11 users, 8 listings, 2 admins. No `google` identity exists anywhere —
**Google sign-in has never run against this project.**

## 2. Direct answers to your questions

**Does Google sign-in already exist?** No. The app has no
`signInWithOAuth()` call, the staging project has no Google client ID or
secret, and no account has a Google identity.

**Does email confirmation work for an ordinary user today?** No.
Supabase's built-in mail sender (the only one available without SMTP) delivers
**only to members of the Supabase organisation that owns the project**, and is
capped at **2 messages per hour for the whole project** — the docs call it
"not meant for production". A normal visitor who signs up gets an account that
can never be confirmed, and Supabase refuses the sign-in
(`email_not_confirmed`). This was demonstrated in the last task: the account
row is created, no mail is delivered.

**Does password reset work for an ordinary user today?** No, for the same
reason: `resetPasswordForEmail()` returns 200 and nothing arrives.

**Has any of this been verified in a browser on staging?** No. The last
recorded browser run (`tests/e2e/day1.e2e.mjs`) drives a local harness with
confirmation switched off, and it predates this branch (it still types into a
"Student email" field). Playwright's browser download is blocked in this
sandbox (`cdn.playwright.dev` is not on the egress allow list), so the
browser suite has not been re-run here. Signup, login, logout, listing
creation and approval **have** been proven against staging by SQL-level
sessions carrying real JWT claims (see `public-marketplace-2026-12-04.md`).
What has never run is a real click-through in a browser against staging.

**What is missing for each flow?**

| Flow | Missing pieces |
| --- | --- |
| Signup | a mail server (or a way to skip the confirmation step); a `site_url` that points at a live build, not a stale one |
| Login | nothing, once the account is confirmed |
| Logout | nothing |
| Password reset | a mail server; a live `site_url` / redirect entry for the final host |
| Google sign-in | Google Cloud OAuth client, Supabase provider switch, ~40 lines of app code, one button in the UI |

## 3. The three options

### Option 1 — email + password, with real confirmation and reset mail

**New user:** enters name, email, password → opens the link in the inbox →
signs in. **Signs in again:** email + password. **Recovers access:** "Forgot
password" → link → new password → forced re-login.

**What Vikka needs**

* A sending domain, because Gmail/Yahoo/Microsoft reject or spam-filter mail
  whose `From` is `@gmail.com`. Without your own domain the only workable
  trick is Brevo's *single-sender verification* (free, 300/day, sends from a
  Gmail address over HTTPS) — it technically works but mail regularly lands in
  spam and looks unofficial.
* A transactional provider: **Resend** (3,000/month, 100/day free, needs a
  verified domain), **Brevo** (300/day free, no domain strictly required),
  or **AWS SES** (cheapest at volume, most setup).
* Supabase → Authentication → SMTP settings: host, port, user, password,
  sender address; then raise the email rate limit from 2/hour.
* `site_url` and the redirect allow-list must name the real host.

**Cost:** domain ~US$10–15/year (.com at Cloudflare Registrar is sold at
cost; `.lk` is dearer). Everything else is free at this size.
**Effort:** 30 minutes of my work + 15 minutes of yours + DNS propagation
(usually minutes, up to 72 h).
**What I can do:** the Supabase SMTP configuration via the Management API, the
templates, the redirect allow-list, the rate limit, and the in-app copy.
**What you must do:** create the provider account, verify the domain at your
DNS provider, and paste the SMTP credentials into the Supabase dashboard (or
authorise me to set them — I will not ask you to paste a secret in chat).

**Existing data:** untouched. Accounts keep `id`, `user_roles`, listings,
requests. `hirumalsha21@gmail.com` has **no password**, so under this option
you would need me to set one through the Auth Admin API (no mail needed). That
is exactly the PowerShell script already delivered.

### Option 2 — Google as the main sign-up and sign-in method

**New user:** "Continue with Google" → pick account → consent → in. No email is
sent, so nothing depends on SMTP. **Signs in again:** same button; the session
survives and refreshes on its own. **Recovers access:** through Google (Google
is the credential holder); if the Google account is lost, there is no
self-service recovery — an admin would reset the account.

**What Vikka needs**

* A Google Cloud project → OAuth consent screen (External) → Web application
  OAuth client. Authorised redirect URI is the **Supabase** callback:
  `https://fywxlfuusftsqbosxdzq.supabase.co/auth/v1/callback`.
* Google client ID + secret entered in Supabase → Authentication → Providers →
  Google (`external_google_enabled`).
* Supabase `site_url` / allow-list entries for the app origin(s).
* App code: `signInWithOAuth({ provider: 'google' })` + a "Continue with
  Google" button + handling the returned session. Roughly 40 lines.
* Publishing: sign-in only needs `openid email profile`, which Google classes
  as **non-sensitive** — no scope verification, and per Google's own docs an
  app requesting only those scopes serves any Google user even while the
  consent screen sits in *Testing* (no 100-test-user allow-list, no 7-day
  token expiry). Pressing **Publish app** is still the right move; brand
  verification is optional and only affects whether your name and logo appear.

**Cost:** zero. **Effort:** ~1 hour of mine, ~10 minutes of yours (create the
client, paste two values into the Supabase dashboard).
**What I can do:** all the app code, the Supabase provider switch (given the
credentials), `site_url`, the allow-list, and the tests.
**What you must do:** create the Google Cloud project and OAuth client; hand me
the client ID and put the secret straight into Supabase (never in chat).

**Existing data:** untouched, and better than untouched for you —
`hirumalsha21@gmail.com` currently **cannot sign in at all** (no password).
With Google enabled, Supabase auto-links a Google identity to the existing
user **with the same verified email**, so that account starts working without
any password, and keeps its id, role and anything it owns.

**The catch:** it excludes people without a Google account, and it strands the
email/password accounts that already exist (`admin.a@vikka.test`, `buyer.a@`,
`buyer.b@`, `dasunthenura44@gmail.com`) unless password login stays available.

### Option 3 — both

Both buttons on the same form. Email + password for anyone, Google for
convenience. Everything in Options 1 and 2 applies; the only extra work is that
both paths must land on the same account, which Supabase does by itself when
the verified email matches (automatic identity linking).

**Cost:** the domain and mail provider from Option 1 (Google is free).
**Effort:** Option 2 first (no domain needed), Option 1 when the domain is
ready.
**Existing data:** the strongest story. Every current account keeps its id and
role; the Google accounts get a working sign-in; the password accounts keep
theirs; and a single account can hold both identities.

## 4. Recommendation

**Option 3, switched on in two steps: Google first, then email + password.**

Plain reasons:

1. **Google can go live today at zero cost and without a domain.** It removes
   the one blocker that has stopped every public sign-up so far — no mail
   server. That is the fastest honest path to a marketplace that people can
   actually join.
2. **Email + password must stay.** It is what you have built and tested, it is
   the fallback for anyone without Google, and it is the only way a user can
   recover an account on their own terms. Dropping it (pure Option 2) would
   strand four existing accounts and make recovery an admin job forever.
3. **Requiring a domain is a one-time US$10–15, not a redesign.** Once
   `vikka.something` exists, Resend or Brevo gives professional-looking
   confirmation and reset mail, and the same domain makes the Cloudflare site
   address stable instead of a rotating preview URL.
4. **Your existing Gmail account is the strongest argument for Google.** It has
   no password, so today it cannot sign in at all. Enabling Google fixes it by
   linking, keeping its user id, role and data — no migration, no password
   handed around.

**If you will not buy a domain at all:** take Option 2 now (Google as the
public front door) and keep the email/password form for the accounts that
already have passwords, with resets done by me through the Auth Admin API on
request. Recovery for ordinary users is then manual, which is the honest
trade-off of no domain and no SMTP.

## 5. Staging plan for Option 3 (nothing runs until you choose)

**Phase A — Google (no domain, no email)**

1. You create the Google Cloud OAuth client (External, Web application,
   redirect URI `https://fywxlfuusftsqbosxdzq.supabase.co/auth/v1/callback`)
   and press **Publish app**. You put the client ID + secret into Supabase's
   Google provider page yourself, or hand me the ID and set the secret
   directly in the dashboard.
2. I enable `external_google_enabled` on staging, confirm `site_url` and the
   allow-list include the live preview host, and add the "Continue with
   Google" button with `signInWithOAuth({ provider: 'google' })` plus a
   callback screen that reports a cancelled or failed consent clearly.
3. I rebuild the preview from this branch (staging keys inlined) and restart
   the sandbox preview so both hosts work.
4. Browser tests, scripted and also written down so you can repeat them:
   * new Google account → lands signed-in, gets the `buyer` role, no campus
     fields, can create a listing and upload a photo;
   * sign out → sign in with Google again → same account, same listings;
   * `hirumalsha21@gmail.com` → Google sign-in attaches to the **existing**
     account (same user id, `created_at` still 2026-10-18), no duplicate row;
   * a regular Google account opens `/admin` → refused ("Admin access
     required"); `admin_approve_listing` returns 42501 for it;
   * cancelled consent → back on the form with a plain message, no session.

**Phase B — email + password (when a domain exists)**

5. You add the domain, verify it at the provider, and create the sending key.
   You paste the SMTP settings into Supabase → Authentication → Emails.
6. I set the sender name, confirmation and recovery templates, raise the
   email rate limit to something sized for the audience (start at 60/hour),
   point `site_url` at the final host, and add the production redirect URI.
7. Browser tests:
   * signup with a non-team address → mail arrives in a normal inbox →
     link opens the app → signed in;
   * signup with the same address twice → clear "already registered";
   * unconfirmed account cannot sign in (and cannot write, proven by SQL);
   * "Forgot password" → mail arrives → new password → old password refused,
     new one works, session forced out first;
   * a Google-created account adds a password: after the reset the same user
     id signs in both ways (one account, two identities);
   * logout clears the session and a refresh does not restore it.

**Phase C — roles and release**

8. You create your account and tell me its email; I grant the `admin` role to
   **that id only** and show that a second regular account is refused.
9. Full suite: SQL (900), smoke (145), vitest (231), `tsc`, production build.
10. Report the preview URL and evidence, then wait for your approval before
    merge or any production change.

## 6. What this review did not do

No code changed, no Supabase setting changed, no deployment, no DNS, no merge.
PR #17 stays open, production `vbaonyuafhdackzemgtf` untouched, campus
verification still "Coming soon" and still non-blocking.
