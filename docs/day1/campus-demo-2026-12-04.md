# Campus presentation: demo login and run sheet

**Date:** 4 December 2026
**Scope:** PR #17 (branch `arena/fca991e7-vikka`), staging project `fywxlfuusftsqbosxdzq`
**Preview:** https://arena-9153f600-vikka.vikka.pages.dev
**Status:** demo access **built, tested and live on staging**; accounts and sample data **waiting on the team list**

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

## 3. Steps for you (Supabase Dashboard)

Passwords are set here and **never** go in chat, in this repository, or into any
frontend variable.

1. Open **Authentication → Users → Add user → Create new user** on
   `vikka-staging`.
2. Create three users:
   * a **seller** (team member 1, their Gmail address)
   * a **buyer** (team member 2, their Gmail address)
   * **your own** Gmail address — this one will be the demo admin
3. For each, set the password yourself and hand it to that person in person or
   over a private channel.
4. Tick **Auto Confirm User** for each. (If you forget, the grant in step 5
   confirms the account for you — but ticking it is tidier.)
5. Send me the three addresses, in this order: seller, buyer, admin. You do not
   need to send passwords, and please do not.

Recreating an account that signs in with a Gmail address you already own is
enough — no email is ever sent to it.

---

## 4. Steps for me (once you send the addresses)

1. `select public.grant_demo_access('<id>', 'campus demo seller')` for each.
2. Give **only the admin** the `admin` role, so
   `is_demo_admin` is true for exactly one account.
3. Seed sample data on the demo seller: one approved listing with a photo, one
   pending listing, one active request, so every screen has content.
4. Run the whole chain on the preview and record Pass/Fail per step (§6).
5. Report, then **stop and wait for your approval** before PR #17 is merged or
   production is touched.

---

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
