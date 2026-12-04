# Email + Password authentication — inspection and plan (04 Dec 2026)

Read before any destructive step. Everything below was checked against the
branch (`56459d2`) and the live staging project `fywxlfuusftsqbosxdzq`.

## 1. What exists today

### In the app

| Requirement | State | Where |
| --- | --- | --- |
| 1. Email + password registration | **works** | `App.tsx` `submitEmail()` → `auth.signUp()` |
| 2. Full name at registration | **works** | form field → `options.data.full_name` → `profiles.full_name` by trigger; the harness proves it |
| 3. Email confirmation | **built, cannot deliver** | signup → "Check your email" step; the link is `{{ .ConfirmationURL }}` → `#access_token…&type=signup`; the client consumes it with `detectSessionInUrl` |
| 4. Email + password login | **works** | `handleLogin()` → `signInWithPassword()` |
| 5. Forgot password + reset | **built, cannot deliver** | `resetPasswordForEmail()` → recovery link → `type=recovery` in the URL hash → reset form → `updateUser({ password })` → forced `signOut()` |
| 6. Logout + persistent sessions | **works** | `signOut()`; the client is created with `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: true` |
| 7. Preserve ids, profiles, listings, roles | **nothing to do** | no migration in this plan; the account model is untouched |
| 8. Clients cannot self-assign admin | **enforced** | `user_roles` has no INSERT/UPDATE/DELETE grant for `anon`/`authenticated`; tested in SQL, smoke and vitest |
| 9. Campus verification "Coming soon" | **works** | `set_my_registration_no` refuses; the UI says Coming soon; no badge |
| 10. Remove Google buttons/deps | **not done yet** | `App.tsx` has the button on both panels, `src/lib/google.ts`, `google.test.ts`, `tests/day1.google-auth.test.ts`, CSS |

### In the staging project

| Setting | Value | Consequence |
| --- | --- | --- |
| `external_email_enabled` | `true` | email + password is on |
| `disable_signup` | `false` | public sign-up open |
| `mailer_autoconfirm` | `false` | confirmation is **required** |
| `mailer_allow_unverified_email_sign_ins` | `false` | an unconfirmed account cannot log in |
| `smtp_host` | **`null`** | **no mail is delivered** |
| `rate_limit_email_sent` | `2` | built-in sender, hard limit |
| `site_url` | `https://arena-9153f600-vikka.vikka.pages.dev` | redirect target |
| users / listings / admins / google identities | 11 / 8 / 2 / **0** | **no Google identity exists**, so removing Google strands nobody |

## 2. The one thing that cannot be finished without you

**Email confirmation and password reset cannot reach an ordinary user on
staging or production until a mail server exists.** Supabase's built-in sender
delivers *only to members of your Supabase organisation* and allows *2 messages
per hour for the whole project* — its own docs call it "not meant for
production". With `mailer_autoconfirm: false` this means: a visitor can sign up,
but the confirmation link never arrives, so they can never log in.

So requirement 3 and requirement 5 are **code-complete but delivery-blocked**.
There are exactly three honest choices:

| Choice | Effect | Recommended? |
| --- | --- | --- |
| **A. Custom SMTP (Resend / Brevo / SES)** | confirmation and reset really arrive; every requirement met | **yes** — needs you to create one account and verify a sender |
| **B. Brevo single-sender** (no domain) | works without owning a domain, sends from a Gmail address; lands in spam more often, looks unofficial | acceptable stop-gap |
| **C. `mailer_autoconfirm: true`** | sign-up logs people straight in, no mail at all; but reset is impossible and anyone can register an address they do not own | **no**, and it breaks requirement 3 |

The code and tests I am about to write work identically under A, B or C; only
the Supabase SMTP setting differs, and C would additionally need a UI change.
**I will not flip `mailer_autoconfirm` — that is your decision.**

## 3. What I will change now (non-destructive)

1. **Remove Google from the release UI** — delete `src/lib/google.ts`,
   `src/lib/google.test.ts`, `tests/day1.google-auth.test.ts`, and the button,
   divider, notes and OAuth-redirect effect in `App.tsx`; drop the button CSS.
   No Supabase provider change is needed: Google was never enabled.
2. **Close the confirmation gaps** that exist today:
   * signup: trim + require the full name and cap it at 100 characters before
     the request is sent (the database already caps it);
   * unknown/blank name: a plain message, no request;
   * login with an unconfirmed address: a message that says *what to do*, plus a
     **"Resend the confirmation email"** button (`auth.resend({ type: "signup" })`)
     — there is no way back today if the first mail is lost;
   * the "Check your email" screen gets the same resend button, rate-limited on
     screen so it is not a mail bomb.
3. **Remove the Google wording** from the recovery screen (the hint about
   passwordless accounts no longer applies).
4. **Tests** (`tests/day1.email-auth.test.ts`, against the local
   Supabase-compatible server), covering exactly the five flows you named:
   * registration stores the full name on the profile and starts as `buyer`;
   * the confirmation mail exists, its link verifies, and login is refused
     before it is used;
   * login works after confirmation and the session survives a fresh client
     that reads the same token (persistence path);
   * logout drops the session and the old token is rejected by the API;
   * reset: request → recovery mail → new password → the old password is
     refused, the new one works, and a second reset attempt still needs the
     link.
5. **Documentation**: the Cloudflare Pages environment-variable steps (only
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, plain text, never
   the service-role key, plus the redirect allow-list), and the exact SMTP steps
   for whichever provider you pick.

## 4. What I will not touch

* No migration, no deletion, no account edits: ids, profiles, listings, roles
  stay exactly as they are (11 users, 8 listings, 2 admins).
* No Cloudflare Worker auth: Supabase stays the only auth provider; Pages only
  serves the static build.
* No service-role key anywhere near the browser or a `VITE_` variable.
* Production `vbaonyuafhdackzemgtf`, PR #17 and the merge stay untouched.
* `mailer_autoconfirm` stays `false` until you choose A, B or C.

## 5. Verification limits in this environment

* Frontend unit/integration tests and the local Supabase harness: **run here**.
* A real browser against staging: **cannot run here** — Playwright's Chromium
  download host (`cdn.playwright.dev`) is blocked by the sandbox egress list,
  and the sandbox itself cannot open connections to `*.supabase.co`. The
  repository's browser script (`tests/e2e/day1.e2e.mjs`) is therefore stale
  (it still types into a "Student email" field that no longer exists) and I will
  update it so you or I can run it where a browser exists.
* Staging checks I *can* do: configuration reads, SQL-level assertions carrying
  real JWT claims, and the relay of a confirmation/reset request (whether
  Supabase *accepts* it and what it answers), which is exactly what proves the
  SMTP gap.


---

## 6. Done after the inspection (04 Dec 2026)

Committed on `arena/fca991e7-vikka`, nothing destructive:

* **Google removed from the release UI** — `src/lib/google.ts`, its test, the
  Google flow test, the buttons, divider, notes, the OAuth redirect effect and
  the button CSS are gone. The production bundle contains no "Google" string.
  No Supabase provider change was needed: Google was never enabled, and there
  are still **0** Google identities on staging, so nothing was stranded.
* **`src/lib/emailAuth.ts`** — validation, message mapping, and
  `resendConfirmation()`, with 20 unit tests.
* **`App.tsx`** — full-name validation before sign-up, readable errors for
  sign-up / login / recovery / new password, an unconfirmed login now offers
  **"Send the confirmation email again"** with a 60-second cooldown, and the
  "Check your email" step explains that the link signs you in, is single-use
  and expires.
* **`tests/day1.email-auth.test.ts`** — 13 tests against the local Supabase
  server covering registration (name on the profile, `buyer` role),
  confirmation (mail, refusal before confirming, single use), resend,
  login + session restored from stored tokens, logout (old token rejected with
  401), wrong password (same answer as an unknown address), reset (mail, new
  password, old password refused, link single use), and a client being unable
  to write `user_roles`.
* **Local harness** gained the two endpoints those tests need: `POST /resend`
  and revocation of a signed-out access token (test infrastructure only).
* **`tests/e2e/day1.e2e.mjs`** updated to the current form (it still typed into
  a "Student email" field that no longer exists).

### Results

| Suite | Result |
| --- | --- |
| Frontend vitest | **272 passed / 0 failed / 27 files** (was 248) |
| SQL suite | **900 passed / 0 failed / 32 files** |
| Smoke run | **145 passed / 0 failed** |
| `tsc --noEmit` | clean |
| Production build | succeeds; no Google string in the bundle |

### Still blocked, exactly as predicted in §2

Delivering confirmation and reset mail to an ordinary address needs SMTP. Until
that exists, a real visitor can register but cannot confirm, and a forgotten
password cannot be recovered. `mailer_autoconfirm` is still `false`; I have not
changed it.

## 7. What the person sees after each link (added this round)

* A confirmation link now lands on the **dashboard**, signed in, with
  "Your email is confirmed. You are signed in."
* A confirmation link that is expired or already used lands on the **login
  form** with "That confirmation link has expired or was already used. Log in,
  or request a new link."
* Warning messages in the toast are amber, not the green success colour, and
  use a bell icon instead of a tick.
* A failed logout no longer shows a raw browser alert; it shows a readable
  notice and leaves the session alone.
* The one-time-link type is read before the Supabase client is created (the
  client consumes the tokens), through `callbackTypeOf()` in
  `src/lib/emailAuth.ts`, with 5 tests. Tokens are never stored or printed.

## 8. The one decision only you can make: how mail leaves the project

Confirmation and reset mail are both sent by the Supabase project. Right now the
project has **no custom SMTP**, so it uses Supabase's built-in sender, which only
delivers to addresses on the project's own team. An ordinary visitor therefore
cannot confirm or reset. Everything else in the flow is finished and tested.

Three ways forward, in the order I recommend them:

### A. Custom SMTP (recommended) — a real transactional sender

Needs a verified sending domain, which you said is out of scope for now, so this
is the option to pick when Vikka gets its own domain.

1. Create the account (Resend free: 3,000/month, 100/day; Brevo free: 300/day;
   AWS SES: cheapest at volume).
2. Have the provider verify the sending domain (SPF + DKIM DNS records).
3. Supabase dashboard → **Authentication → Emails → SMTP Settings** → enable
   custom SMTP and enter host, port `587`, username, password, sender address,
   sender name. The password goes into the Supabase dashboard only — never into
   this chat, a file, or a Cloudflare variable.
4. Set **Rate limit for sending emails** to a sane value (it unlocks once
   custom SMTP is on; the built-in sender is capped at 2/hour).
5. Send a test sign-up and a password reset to a real outside address.

### B. Brevo "single sender" without a domain (works today, deliverability is weaker)

Brevo lets a Gmail address be a verified *single sender*, so mail can go out
today without owning a domain. Mail sent `From` a free mailbox is more likely to
land in spam, and it cannot be authenticated with SPF/DKIM for that domain.

Steps are the same as A, except that in Brevo you verify a single sender address
instead of a domain, and you use Brevo's SMTP relay credentials
(`smtp-relay.brevo.com`, port `587`) in the Supabase SMTP form.

### C. Auto-confirm every address (`mailer_autoconfirm: true`) — not recommended

Turns confirmation off entirely. Nobody can confirm, so nobody can reset a
password either, and any address can be claimed. It makes the tests pass and the
requirement unmet. I will only change this setting if you tell me to in so many
words.

### What does not change, whichever you pick

* Nothing about the frontend build, the URL allow-list, or the Cloudflare
  variables. `VITE_SUPABASE_URL` and the publishable key are already correct;
  the service-role key is still nowhere near the browser.
* The redirect allow-list already contains the sandbox preview origin
  (`https://4173-iepjjkqsp0g42g495bxue.e2b.app`). When the app moves to its real
  Cloudflare Pages hostname, that hostname must be added to **Authentication →
  URL Configuration → Redirect URLs** and to `site_url`, or the confirmation and
  reset links will bounce.
