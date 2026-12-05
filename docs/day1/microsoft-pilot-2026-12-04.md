# CINEC Microsoft sign-in pilot and team-only pilot — 04 Dec 2026

**Tested commit:** `34ff2c793f8ef2797d2049f4c61f9054becb65fc` (PR #17 head, docs-only on top of `58a48f0`)
**Staging Supabase:** `fywxlfuusftsqbosxdzq` (`vikka-staging`)
**Staging preview:** <https://arena-9153f600-vikka.vikka.pages.dev>
**`main`:** `5e066fb`, untouched. PR #17 and PR #16 **open**. Nothing merged,
nothing deployed, no production setting changed.

---

## 0. Headline

| Option | Result |
| --- | --- |
| **A — CINEC Microsoft (Entra) sign-in** | **Blocked.** Not "configured but untested": there is **no Microsoft sign-in code in the repository at all**, and the staging project has `external_azure_enabled = false` with no client id or secret. It needs an app registration from CINEC IT *and* a build. |
| **B — Team-only pilot** | **Config: Pass** (signup closed, verified by HTTP). **Provisioning: Blocked** (no invite email possible without SMTP). **Production URL: Blocked** (that deployment is a stale pre-Day-3 build and I will not change production settings without your approval). |

I did **not** flip anything in production. The staging project is now in the
pilot configuration described in §2, and §2.5 says exactly how to undo it.

---

## 1. Option A — Microsoft sign-in: what exists today (Fail), and what it needs

### 1.1 There is no OAuth path in the app

Grepping the whole repository for `signInWithOAuth`, `azure`, `microsoft`,
`entra`, `SAML` and `sso` returns **nothing** except unrelated UI strings
("Cameras & Accessories"). The auth screen only implements
`signInWithPassword`, `signUp`, `resetPasswordForEmail` and
`updateUser`. Supabase's own config shows
`external_azure_enabled: false`, `external_azure_client_id: null`,
`external_azure_secret: null`, `saml_enabled: false`.

So a CINEC Microsoft button does not exist to point at a tenant yet. Turning
`external_azure_enabled` on by itself would change nothing in the UI — a
`signInWithOAuth({ provider: "azure" })` call, the callback handling and the
account-linking path all still have to be written and tested. That is a build
item on PR #17, not a dashboard switch.

### 1.2 The eligibility model must survive the change

This is the part that needs a decision before any code is written. Today:

```
is_eligible_student(user) =
      email_confirmed_at is not null
  and email ~* '^[^@[:space:]]+@student\.cinec\.edu$'   -- is_student_email()
  and profiles.registration_no ~ '^[A-Z0-9/-]{4,40}$'
```

(`supabase/migrations/20261203091000_student_eligibility.sql`)

Microsoft sign-in answers the first two conditions but **never supplies a
registration number** — Entra has no such claim for a student. So the correct
design keeps the existing rule and simply adds a trusted identity source:

1. the student signs in with their CINEC Microsoft account;
2. Supabase creates/links the user with the email Entra returns;
3. the domain check still runs on that email — **if Entra returns anything
   other than `@student.cinec.edu`, the account is not eligible** and the app
   shows the existing "not a student address" notice;
4. the student still enters their registration number once
   (`set_my_registration_no`, which refuses any non-student address — verified
   in §2.4);
5. admins are still the only ones with admin rights.

Nothing in that flow weakens the current checks. A Microsoft account on
`gmail.com`, a personal Microsoft account, or a staff account on a different
CINEC domain would all sign in successfully and then be `eligible: false`,
exactly like the personal account tested in §2.4.

### 1.3 What CINEC IT has to approve or configure

Send them this. Everything below is on their side; the Supabase/entra wiring
after it is maybe an hour of work on our side once the values exist.

**Request to CINEC IT — app registration in the CINEC Entra tenant**

1. **Register an application** in Microsoft Entra ID → *App registrations* →
   *New registration*.
   - Name: `Vikka.lk marketplace (pilot)`
   - Supported account types: **"Accounts in this organizational directory
     only (CINEC — Single tenant)"**. Multi-tenant must not be used; we only
     want CINEC identities.
   - Redirect URI: platform **Web**, value
     `https://fywxlfuusftsqbosxdzq.supabase.co/auth/v1/callback`
     (staging; the production project would use
     `https://vbaonyuafhdackzemgtf.supabase.co/auth/v1/callback`).
2. **Client secret**: *Certificates & secrets* → *New client secret* →
   record the **Value** (not the Secret ID) and its expiry. Give us the value
   through a password manager, never by email or chat.
3. **API permissions**: Microsoft Graph → **delegated** `openid`, `email`,
   `profile`, `User.Read` (all already consented at tenant level in most
   tenants). Then **Grant admin consent** for the CINEC tenant — without
   consent, every student's first sign-in fails with
   `AADSTS65001`.
4. **Token configuration**: ensure the ID token carries an **email claim**.
   If CINEC uses `userPrincipalName` as the sign-in name and students' UPNs
   are `something@student.cinec.edu`, nothing more is needed. If the UPN is a
   student number (`@cinec.edu`) and the mailbox lives in a separate
   `proxyAddresses`/`mail` attribute, add an **optional claim for `email`** and
   tell us which claim will hold the `student.cinec.edu` address.
5. **Restrict who can sign in** (recommended): *Enterprise applications* →
   the app → *Properties* → "Assignment required?" **Yes**, then assign a
   security group such as `Vikka Pilot Students`. That keeps the pilot to a
   named group even before the app-level checks run.
6. **Tell us three values**: *Application (client) ID*, *Directory (tenant)
   ID*, and the client secret. Also confirm the tenant's
   `https://login.microsoftonline.com/<tenant-id>` URL.

**Questions that decide whether this pilot is even viable**

- **Are CINEC *students* actually in the Entra tenant?** Many colleges put
  staff and faculty in Entra but issue student mail through Google Workspace
  or a separate student tenant. If students are not Entra identities, this
  pilot cannot cover them and option A is the wrong shape.
- If students *are* in Entra, are they in the **same tenant** as staff, or a
  second tenant? A single-tenant app registration only serves one.
- Does CINEC enforce **Conditional Access / MFA / compliant-device** policy
  on that app? That is fine for us, but it should be known before testing,
  because a failed CA policy looks identical to a broken integration.
- Is the student email domain really **`student.cinec.edu`**, and will Entra
  return exactly that in the claim? Vikka's whole eligibility rule keys on
  that exact domain, so any variant (`@stu.cinec.edu`, `@cinec.edu`) means the
  rule has to change — which we would rather not do silently.

**Until those three values exist, no amount of configuration on our side can
produce a working Microsoft button**, and I cannot test the flow even with
them, because driving a Microsoft login needs a browser (see §3).

---

## 2. Option B — team-only pilot on staging: what I did and proved

I ran the pilot on **staging**, not on the production URL, because the
production URL is currently the wrong build (§2.6) and changing production
needs your approval.

### 2.1 The change

| Setting (staging) | Before | After |
| --- | --- | --- |
| `disable_signup` | `false` | **`true`** |
| email/password sign-in for existing users | on | **unchanged, on** |
| `mailer_autoconfirm` | `false` | unchanged (confirmation still required) |
| `site_url` / allow-list | preview + localhost | unchanged |
| Public (guest) read access | allowed by RLS | **unchanged** |

Nothing else was touched: no migration, no code, no bucket, no role.

### 2.2 New visitor cannot create an account — Pass

`POST /auth/v1/signup` with a `student.cinec.edu` address, using the public
key, straight to the hosted project:

```
HTTP 422  {"code":422,"error_code":"signup_disabled",
           "msg":"Signups not allowed for this instance"}
```

For contrast, the same call **before** the change returned `200` and created
the account — so the change is what closes it, and I deleted that probe user
afterwards (staging is back to its 8 accounts).

### 2.3 Approved member can still sign in and is eligible — Pass

Password sign-in for a provisioned student, after closing signup:

```
POST /auth/v1/token?grant_type=password  ->  200
  role: authenticated, bearer issued, email: seller.test@student.cinec.edu

POST /rest/v1/rpc/my_marketplace_eligibility  ->  200
  {"role":"buyer","eligible":true,"student_email":true,
   "email_confirmed":true,"student_eligible":true,
   "registration_no_set":true,"admin_exempt":false}
```

So closing signup does not lock out existing/provisioned members, and their
student features still work.

### 2.4 Personal and ineligible accounts cannot use student features — Pass

A `@gmail.com` account (already present on staging) signed in successfully —
as it must, an account exists — and was then:

| Call | Result |
| --- | --- |
| `my_marketplace_eligibility` | `200` `{"eligible":false,"student_email":false,"student_eligible":false,"registration_no_set":false}` |
| `set_my_registration_no` | **`403` `hint: student_eligibility`** — "Confirm a student.cinec.edu email address before saving a registration number" |
| `POST /rest/v1/listings` | **`403` `hint: student_eligibility`** — "Only accounts with a confirmed student.cinec.edu email and a saved registration number can create a listing" |

The refusal is in the database, not the UI, so a personal Microsoft account or
a staff account would hit exactly the same wall.

### 2.5 Admin stays with moderators only — Pass

- Exactly one account on staging holds `role = admin`; the team members are
  `buyer`.
- A `buyer` calling `admin_approve_listing` gets **`403` "Only admins can
  approve listings"**.

### 2.6 Guest browsing stays public — Pass

`GET /rest/v1/listings?status=eq.approved` with only the publishable key
returns `200` and the approved listing. Signing up is closed; reading is not.

### 2.7 What is still Blocked in option B

**(a) Provisioning the team's accounts.** With signup closed there is no
self-serve way in, so each member needs an account created *by us*. That
requires either:

- **Dashboard → Authentication → Users → "Invite user"** (per member), which
  sends an invite email — and email is not configured (§ earlier report: no
  SMTP on staging, built-in mailer limited to 2/hour); **or**
- the same invite through the Admin API with the service-role key — and the
  invite still needs a mailbox; **or**
- hand-inserted rows, which is what produced the broken logins (NULL
  `instance_id`/`aud`/`role`) that had to be repaired earlier. I do not
  recommend it for real people.

So **the pilot cannot onboard a single team member from here** until either
Resend/SMTP works or you create the users in the dashboard. That is the one
piece of "provision accounts only for approved team members" I cannot do.

**(b) The production URL.** <https://vikka.pages.dev/> currently serves
`assets/index-1igrQECY.js` (495,772 B): a **pre-Day-3 build** that bundles the
**staging** project URL (`fywxlfuusftsqbosxdzq`) and none of the Day-3
features. It is also not the same code as PR #17. Pointing a team pilot at it
would mean the team tests old code against the staging backend. To make it a
real pilot URL we would need the production deployment to be the PR #17 build
(merge + deploy, or a Pages preview built from this branch), and production
`VITE_` variables set to `vbaonyuafhdackzemgtf` — all of which is the release
step that is waiting on your approval.

### 2.8 Undoing the staging change

One call, exactly reversible:

```
update_auth_config(staging, disable_signup = false)
```

The old value was `false`, so this restores the previous state precisely. No
data was created or removed by the pilot apart from the two probe users already
deleted and the temporary test passwords, which were set to `null` again
(`encrypted_password is not null` now matches only the accounts that already
had one: `admin.a@`, `buyer.a@`, `buyer.b@`, `dasunthenura44@`).

---

## 3. Why nothing here was clicked in a browser

The pilot's sign-in and lockout results are HTTP-level (through the hosted
Auth and PostgREST endpoints), not screen-level. This sandbox still has **no
browser**: Chromium cannot be installed because `libnspr4`/`libnss3` are
missing, `apt-get update` cannot reach `deb.debian.org`, and every browser CDN
(`cdn.playwright.dev`, Playwright's Microsoft mirror, `storage.googleapis.com`)
is unreachable. A Microsoft OAuth round-trip is browser-only (it needs the
Entra login page and a redirect chain), so option A is additionally **Blocked
by tooling** on top of being Blocked by CINEC IT.

If you want a rendered check, the fastest path is you opening the preview and
doing one sign-in, or giving me a browser-capable environment.

---

## 4. Recommendation

1. **Ask CINEC IT the six items in §1.3 now** — the tenant questions matter
   more than the credentials: if students are not in Entra, option A has to be
   redesigned around whatever identity source they actually use.
2. **Take option B as the pilot of record**, on a deployment that is actually
   this branch, with signup closed — it is already configured on staging and
   verified end to end at the API level (§2.2–2.6).
3. **Unblock provisioning** — this is the only hard dependency left for a
   team-only pilot. Either finish Resend (blocked on the dead `vikka.lk` zone)
   or invite the 2–3 team members manually from Dashboard → Authentication →
   Users and hand them the password-set link.
4. **Do not point anyone at <https://vikka.pages.dev/> until it is rebuilt** —
   it is old code.

Waiting on your approval before: changing any production setting, merging
PR #17, deploying, or reverting staging's `disable_signup`.
