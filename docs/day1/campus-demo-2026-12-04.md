# Campus presentation: demo login and run sheet

**Date:** 4 December 2026
**Scope:** PR #17 (branch `arena/fca991e7-vikka`), staging project `fywxlfuusftsqbosxdzq`
**Preview (deployed, verified):** https://arena-9153f600-vikka.vikka.pages.dev
**Preview (current branch build):** the Arena live preview for this session, built from
`arena/fca991e7-vikka` with the campus-demo copy; the deployed Pages build predates
the "Campus demo" badge and still uses the neutral student-verification wording.
**Status:** staging is **demo-ready** — three synthetic demo accounts provisioned, granted, sample data seeded; passwords to be set privately in the dashboard

---

## 1. What was decided

| Decision | Result |
| --- | --- |
| Public signup | Stays **disabled** (`disable_signup: true` on staging, verified: `422 signup_disabled`) |
| Who can log in | Only accounts an administrator creates by hand |
| Email address | The team's ordinary **Gmail** address, plus a password set in the dashboard |
| Google / Microsoft SSO | **Not added** |
| SMTP / email delivery | **Not required** for the demo |
| Home and Browse | **Public** for everyone, signed in or not |
| Listing and request writes | Only the **approved demo accounts** (server-side) |
| Moderation (approve listings) | Only the **designated demo admin** |
| CINEC student verification | **Unchanged**, separate rollout after campus approval |

The student rule itself was not weakened. It is still "confirmed `student.cinec.edu`
email + saved registration number". A demo account is a *second, explicitly
granted* way in, and deleting its row puts the account straight back under the
student rule.

---

## 2. How the demo access works

Migration `20261204180000_demo_accounts.sql` (applied to staging):

* `public.vikka_demo_accounts` — one row per approved demo account. RLS on, no
  client grants at all: not even a demo account can read the list.
* `public.is_demo_account(uuid)` — is the account on that list.
* `public.is_demo_admin(uuid)` — on the list **and** holds the existing
  `admin` role. A demo account on its own can never moderate.
* `public.has_marketplace_access(uuid)` — now `eligible student OR demo OR admin`.
  Every write path in the schema already calls this one function (listing
  triggers, photo triggers, storage policies, request lifecycle, reports,
  issues, cancellation, returns), so **no trigger or RLS policy changed**.
* `public.my_marketplace_eligibility()` — same shape, two new fields:
  `demo_access` and `demo_admin`.
* `public.grant_demo_access(uuid, text)` / `public.revoke_demo_access(uuid)` —
  admin-only for real clients; the SQL editor and the service role may call
  them so the list can be filled before anyone signs in.
* A trigger confirms the account's email when it is granted. This matters
  because staging cannot send a confirmation mail.

Client side: `EligibilityNotice`, `OnboardingChecklist` and the account
settings screen now read `demo_access` and say "campus demo access" instead of
asking for a student address the account cannot have.

---

## 3. Demo accounts (created 4 Dec 2026, staging only)

| Role | Email | Password | Demo access | `admin` role |
| --- | --- | --- | --- | --- |
| Seller | `demo.seller@vikka.test` | **not set — see §3.1** | yes | no |
| Buyer | `demo.buyer@vikka.test` | **not set — see §3.1** | yes | no |
| Admin / moderator | `demo.admin@vikka.test` | **not set — see §3.1** | yes | **yes** |

These addresses are synthetic on the reserved `.test` domain, which never
receives mail. They are not the team's real Gmail addresses, so nothing about a
real person's inbox is involved, and the demo can be shown without exposing a
personal account.

Created through the Supabase **Auth admin API** (`POST /auth/v1/admin/users`)
with `email_confirm: true`, so no confirmation mail was needed and public
signup stayed disabled. The temporary passwords used during provisioning were
**cleared immediately after verification** (`encrypted_password = null`), so no
password generated for this demo is usable or known to anyone.

Verified state in the database:

| Check | Seller | Buyer | Admin |
| --- | --- | --- | --- |
| email confirmed | yes | yes | yes |
| `is_demo_account` | true | true | true |
| `has_marketplace_access` | true | true | true |
| `is_demo_admin` | false | false | **true** |
| `user_roles.role` | buyer | buyer | **admin** |

### 3.1 Setting the passwords privately

Step-by-step Windows instructions, including a link-based option that never puts
a password into SQL: **`docs/day1/set-demo-password-windows-2026-12-04.md`**.

The connector cannot hand a password over privately, so set them yourself and
never paste them into chat, a repository file, or a build variable.

**Option A — dashboard form (passwords never touch SQL or history):**
1. Authentication → Users → **Add user → Create new user**.
2. Enter an address from the table above, type the password, tick **Auto Confirm User**, create.
3. Supabase refuses the duplicate address, so instead: delete the existing row
   first (⋯ → Delete user), create the replacement with the same address, then
   tell me and I re-grant demo access and the admin role in one step.

**Option B — keep the existing accounts, set the password in the SQL editor:**
```sql
select set_config('vikka.noop', '', false); -- no-op, keeps the editor happy
update auth.users
   set encrypted_password = crypt('<your-password>', gen_salt('bf')),
       updated_at = now()
 where email = 'demo.seller@vikka.test';
```
Repeat for `demo.buyer@vikka.test` and `demo.admin@vikka.test`, typing the
password directly in the editor. The trade-off is that the statement, and
therefore the password, is kept in the project's SQL history. Option A avoids
that; Option B is faster and keeps the existing grants.

Whichever option you choose, use different passwords for the three accounts.

---

## 3.2 Sample data seeded (demo seller)

| Listing | Type | Price | Status |
| --- | --- | --- | --- |
| Scientific calculator (FX-991EX) | sell | LKR 1,500 | pending (for the admin to approve live) |
| Engineering Mathematics textbook | rent | LKR 250 / week | **approved** (already visible to guests) |
| Casio wrist watch | sell | LKR 900 | pending (a second item in the queue) |

Photos are deliberately not seeded: the demo's first beat is the seller adding
a photo in the wizard, and the presentation is a better story with a live
upload. (The database HTTP bridge cannot send binary bodies, so an operator-side
upload was not possible anyway.)

---

## 4. Remaining operator steps

Only one thing is outstanding: the three passwords (§3.1). Everything else —
accounts, confirmation, demo grants, the single admin, sample data — is done.

After the passwords are set, the run sheet in §6 can be walked end to end.

## 5. Verified so far (staging, 4 Dec 2026)

These ran against the live staging project with throwaway rehearsal accounts
(`dd000000-…`), which were **deleted afterwards**; staging is back to its 8
pre-existing users and the demo list is empty.

| Step | Result | Evidence |
| --- | --- | --- |
| Public signup closed | **Pass** | `422 signup_disabled` |
| Demo grant is admin/operator-only | **Pass** | non-admin `42501`, anon permission denied |
| Grant confirms the account | **Pass** | 3 granted, 3 auto-confirmed, outsider unconfirmed |
| Demo accounts can log in with a password | **Pass** | seller/buyer/admin `200` with access tokens |
| Eligibility for a demo account | **Pass** | `eligible:true, demo_access:true, demo_admin:false/true, student_eligible:false, email_confirmed:true` |
| Demo seller creates a listing | **Pass** | `POST /rest/v1/listings` → `201` |
| **Non-demo** Gmail account creates a listing | **Pass (refused)** | `403`, hint `student_eligibility` |
| Storage upload gate (same policy as photo insert) | **Pass** | demo seller `current_user_has_marketplace_access()` true, outsider false, guest false |
| Demo seller tries to approve a listing | **Pass (refused)** | `403 "Only admins can approve listings"` |
| Demo admin approves the listing | **Pass** | `204` → status `approved` |
| Guest sees the approved listing | **Pass** | `GET /rest/v1/listings?...` → `200` with the row |
| Buyer sends a request | **Pass** | `submit_request` → `200`, status `pending` |
| Seller accepts | **Pass** | `respond_to_request` → `200`, status `accepted`, `agreed_price 1500.00` |
| Transaction completes | **Pass** | both `confirm_handover` → status `completed` |
| Demo account cannot read the allow list | **Pass** | `0` rows |

**Not probed live, and why:** the actual **binary photo upload** cannot be sent
through the database HTTP bridge (it refuses non-JSON bodies, and the Storage
API rejects `application/json` with `415`). The storage insert policy is the
same `current_user_has_marketplace_access()` check that was probed directly, and
real-byte uploads are covered by the local smoke suite (154/154, including photo
upload and signing). The step is therefore "policy verified, byte path covered
locally"; the user should click it once in the browser to close it out.

---

## 6. Run sheet for the presentation

Open https://arena-9153f600-vikka.vikka.pages.dev

1. **Guest, no login** — Home and Browse show approved listings. Nothing is
   hidden behind a login.
2. **Seller** (their Gmail + password) — account badge reads *Campus demo*;
   post an item, add a photo, submit. It goes to *pending*, not public.
3. **Admin** (your Gmail + password) — moderation queue, approve the listing.
4. **Guest** — reload Browse; the listing is now public.
5. **Buyer** (their Gmail + password) — open the listing, send a request.
6. **Seller** — accept the request.
7. **Both** — confirm the handover; the request completes.
8. **A non-demo Gmail account** (optional, if you want to show the rule) —
   cannot post; the notice explains student verification.

---

## 7. Undo

Remove demo access from everyone, at any time:

```sql
delete from public.vikka_demo_accounts;
```

Then the original student rule is the only way in, and nothing else needs
undoing. To remove a single person:

```sql
select public.revoke_demo_access('<user-id>');
```

To remove one person's moderation rights but keep their demo access:

```sql
update public.user_roles set role = 'buyer' where user_id = '<user-id>';
```

---

## 8. What is still not ready

* **Email delivery** — no SMTP on staging, so no confirmation or reset mails.
  Not needed for the demo because every account is created by hand; still
  blocking for a real rollout.
* **`vikka.pages.dev`** — an older pre-Day-3 build wired to staging. Do not
  present from it; use the `arena-9153f600-vikka` preview.
* **CINEC student verification** — deliberately untouched; it is the rollout
  after campus approval.
* **Production** — not touched. PR #17 is still open and unmerged, as agreed.
