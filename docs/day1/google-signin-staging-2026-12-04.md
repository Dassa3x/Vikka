# Google sign-in — staging rollout (04 Dec 2026)

**Chosen:** Option 3, phase A only — Google sign-in. Email/password stays in the
app exactly as it is (no SMTP, no sender domain; reset mail is deferred).
**Scope:** staging `fywxlfuusftsqbosxdzq` only. Production
`vbaonyuafhdackzemgtf` untouched, PR #17 open and unmerged, no merge.

---

## 1. What I changed in the app (done, committed)

| File | Change |
| --- | --- |
| `frontend/src/lib/google.ts` | new: `startGoogleSignIn()` (`signInWithOAuth({ provider: "google" })`, `redirectTo = origin + "/"`, `prompt=select_account`), plain-language error mapping, OAuth result reading, URL cleanup |
| `frontend/src/App.tsx` | "Continue with Google" button on both the login and the create-account panels, a divider, a note that an existing account with the same email is kept, a line on the recovery screen pointing passwordless users at Google, and a redirect to the dashboard when an OAuth handshake returns a session |
| `frontend/src/index.css` | Google button, divider and note styles |
| `frontend/src/lib/google.test.ts` | 10 tests: provider + redirect asked for, readable messages for "provider not enabled", cancelled consent, redirect mismatch, thrown errors, URL cleanup |
| `frontend/tests/day1.google-auth.test.ts` | 7 tests against the local Supabase-compatible server: a Google-shaped account gets `buyer`, no demo grant, no password login, is eligible and unbadged; an existing account keeps id/role/listings and gains nothing; a client can never write `user_roles`; the operator grant touches exactly one account |

Totals after the change: **248 frontend tests pass (27 files)**, `tsc` clean,
production build succeeds.

## 2. What is still off, and why

`external_google_enabled` is still `false` on staging with a null client ID and
secret. The Supabase connector can read that configuration but cannot write the
Google client ID/secret, and the secret should never pass through this chat.
**You do the two dashboard steps in §3; everything else is already done.**

The preview that serves the new button is the sandbox one built from this
branch:
<https://4173-iepjjkqsp0g42g495bxue.e2b.app/>
(the Cloudflare `arena-9153f600-vikka.vikka.pages.dev` preview is still the
previous build until it is rebuilt).

## 3. Exact Google Console + Supabase steps for you

You need a Google account you can log into as the project owner — any account
is fine, it does not have to be `dasunthenura44@gmail.com`.

### A. Google Cloud — create the OAuth client

1. Open <https://console.cloud.google.com/>. Top bar → project selector →
   **New project**. Name: `Vikka`. Location: *No organization*. **Create**, then
   make sure the new project is selected.
2. Left menu → **APIs & Services** → **OAuth consent screen**
   (newer consoles call this **Google Auth Platform → Audience**).
3. **User type: External** → **Create**.
4. Fill in:
   * App name: `Vikka`
   * User support email: your address
   * Developer contact email: your address
   * Logo, home page, privacy policy: leave empty for now.
   Save through the steps (Scopes: add nothing — the login uses
   `openid`, `email`, `profile` automatically).
5. Go back to **Audience**. Under **Test users** press **+ Add users** and add
   `dasunthenura44@gmail.com` (and any other Gmail you want to test with).
   *This matters only while the app is in Testing; it lets those addresses in
   immediately.*
6. Press **Publish app** → **Confirm**. Status becomes *In production*.
   Sign-in-only apps need no scope verification; a brand-verification prompt
   may appear later and can be ignored — it only affects whether the name and
   logo are shown on the consent screen.
7. Left menu → **APIs & Services** → **Credentials** → **+ Create credentials**
   → **OAuth client ID**.
   * Application type: **Web application**
   * Name: `Vikka web`
   * **Authorised JavaScript origins** — add both:
     * `https://fywxlfuusftsqbosxdzq.supabase.co`
     * `https://4173-iepjjkqsp0g42g495bxue.e2b.app`
   * **Authorised redirect URIs** — add exactly:
     * `https://fywxlfuusftsqbosxdzq.supabase.co/auth/v1/callback`
   * **Create**. Copy the **Client ID** and **Client secret**.

### B. Supabase — switch the provider on

8. Open <https://supabase.com/dashboard/project/fywxlfuusftsqbosxdzq/auth/providers>
   → **Google** → toggle **Enable Sign In with Google**.
9. Paste the **Client ID** and **Client Secret** from step 7. **Save**.
   (Do it here, not in chat.)
10. Same project → **Authentication → URL Configuration**. Confirm:
    * **Site URL**: `https://arena-9153f600-vikka.vikka.pages.dev`
      — leave as is for now; it is the address the Cloudflare preview will have.
    * **Redirect URLs** must contain, one per line:
      * `https://4173-iepjjkqsp0g42g495bxue.e2b.app`
      * `https://4173-iepjjkqsp0g42g495bxue.e2b.app/`
      * `https://arena-9153f600-vikka.vikka.pages.dev`
      * `https://arena-9153f600-vikka.vikka.pages.dev/`
      All four are already there; add any if one is missing.

### C. Tell me

11. Reply "Google is on" — I will confirm from the API that
    `external_google_enabled` is true and a client ID is present, then run the
    browser checks below.

## 4. Browser test plan (runs after §3, on staging only)

Test host: `https://4173-iepjjkqsp0g42g495bxue.e2b.app/`

| # | Check | Expected |
| --- | --- | --- |
| 1 | New Google account → "Continue with Google" → consent | lands on the dashboard, signed in |
| 2 | That account's role and state | `buyer`; eligible; campus verification still "Coming soon"; no badge |
| 3 | It creates a listing and uploads a photo | allowed, no campus fields asked |
| 4 | It opens the admin portal / tries an approval | refused; `admin_approve_listing` returns 42501 |
| 5 | Log out, then "Continue with Google" again | same account, same listings, no duplicate user row |
| 6 | **`dasunthenura44@gmail.com` → Google sign-in** | **signs into the existing account**: user id `d9057ba2-868a-43d6-bfdf-37c6c814457d`, `created_at` still 2026-12-04, email unchanged, one row per email, role still `buyer` until I grant it |
| 7 | Cancelled or denied consent | back on the auth page with a plain message, no session |
| 8 | Google enabled with a bad client id (optional) | readable "not switched on" message, no crash |

Checks 1–5, 7 and 8 can be automated. Check 6 needs the real Google account, so
you press the button and I read the database before and after: that is the
evidence that sign-in attached to the existing row instead of creating a new
one.

## 5. Admin grant — deliberately not done yet

`dasunthenura44@gmail.com` exists once on staging:
`d9057ba2-868a-43d6-bfdf-37c6c814457d`, created 2026-12-04, confirmed, has a
password, role `buyer`, no listings. There is exactly one row for that email
and no duplicate emails in the project, so Supabase's automatic identity
linking cannot pick the wrong account.

After check 6 shows the Google sign-in used that id, the grant is one
statement on that id, and I will show that a second account stays `buyer`.

## 6. Deferred on purpose

* Sender domain, SMTP, confirmation and reset delivery — untouched.
  Password login keeps working for accounts that already have a password;
  new password sign-ups still cannot be confirmed until SMTP exists, and the
  recovery screen now says so.
* Cloudflare preview rebuild.
* Production, merge, PR #17.
* Campus verification — still "Coming soon", still non-blocking.
