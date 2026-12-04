# Public marketplace — staging change record (04 Dec 2026)

**Change:** Vikka is a regular public marketplace. Sign-up with any email address
and a password; once the address is confirmed, the account can create listings,
upload photos and send requests with no campus credentials, no demo allowance
and no administrator enabling it first.

**Where:** staging project `fywxlfuusftsqbosxdzq` only. Production
`vbaonyuafhdackzemgtf` is untouched, PR #17 stays open and unmerged, and nothing
has been deployed to production.

**Preview (built from this branch, talking to staging):**
<https://4173-iepjjkqsp0g42g495bxue.e2b.app/>

---

## What changed

### Database (migration `20261204190000_public_marketplace.sql`)

| Before | Now |
| --- | --- |
| `has_marketplace_access` = confirmed `student.cinec.edu` address **and** a saved registration number, **or** the admin role, **or** the demo allow list | `has_marketplace_access` = `is_regular_account` = signed in **and** email confirmed |
| `require_marketplace_access` message: "Only accounts with a confirmed student.cinec.edu email and a saved registration number can …" | "Confirm your email address before you …", hint `email_confirmation` |
| `set_my_registration_no` stored a number and opened the marketplace | refuses with `42501` "Campus verification is not open yet. You do not need to save a registration number to use the marketplace." |
| `approved_listing_seller_status` badged confirmed students | unchanged, and honest: `false` for every account, because campus verification is not live |
| `my_marketplace_eligibility` | same keys, new meaning: `eligible` = regular account; adds `campus_verified: false` and `campus_coming_soon: true` |

Nothing was dropped. The campus columns, `is_student_email`,
`is_eligible_student`, the demo allow list and every moderation function are
still there, so the campus rollout can switch verification on later without a
rewrite. Every existing row — 11 accounts, 8 listings, profiles, roles, demo
grants — is unchanged.

### Interface

* Sign-up and login ask for **email + password**. The `@student.cinec.edu`
  check is gone from the form and from the client code.
* Home page, trust band, listing page, privacy and terms pages no longer say
  "CINEC students only" / "student email required"; they describe a confirmed
  email address as the one requirement.
* Account Settings shows **Campus verification — Coming soon** instead of a
  registration-number form, and says it is not needed today.
* The onboarding checklist asks for one thing only: confirm your email.
* No account is called "Verified". A confirmed account is labelled "Member";
  the label "Admin" appears only for an admin, and no badge is shown for an
  unverified seller.
* A blocked action now explains the confirmation link rather than student
  verification, and the error hint mapping in `services/types.ts` follows the
  new `email_confirmation` hint (still accepting the old one).

## Sign-up policy

`disable_signup` on staging is now **false**: public sign-up creates **regular
users only**. The sign-up trigger gives the default `buyer` role; `user_roles`
has no INSERT/UPDATE/DELETE grant for `anon` or `authenticated`, so no client
can make itself an admin. The admin role is granted by SQL for exactly the
account the owner names — not yet done, pending that email address.

Confirmation email is required (`mailer_autoconfirm: false`), which is the one
gate left. **Staging has no SMTP server configured**, so this is the practical
limit: Supabase accepts the sign-up but no message is delivered, and the
account cannot confirm. Production therefore needs transactional email before
launch — see "Still needed" below.

## Tests

| Suite | Before this change | Now |
| --- | --- | --- |
| SQL suite (`npm run test:sql`) | 882 pass / 0 fail / 31 files | **900 pass / 0 fail / 32 files** |
| Smoke run (`tsx src/smoke.ts`, real server, real JWT) | 154 checks | **145 pass / 0 fail** |
| Frontend (`vitest run`) | 229 tests | **231 pass / 0 fail / 25 files** |
| `tsc --noEmit` | clean | clean |
| Production build | ok | ok, 181 kB app / 214 kB Supabase / 219 kB React |

New suite `public_marketplace.test.sql` (30 assertions) pins the acceptance
criteria below. The five suites that asserted the old rule were converted
rather than deleted: they now check the rules that still exist (ownership,
storage folder depth, moderation, unconfirmed refusal) instead of the campus
allow list.

### Staging, executed against the live database

Two accounts were created inside one transaction against staging and rolled
back; the state before and after was 11 users and 8 listings.

| Check | Result |
| --- | --- |
| New sign-up gets the `buyer` role, no demo grant, no registration number | pass |
| `my_marketplace_eligibility` for that account | `eligible: true, email_confirmed: true, campus_verified: false, campus_coming_soon: true, student_email: false` |
| Create a listing | pass |
| Attach a photo row | pass |
| Upload the photo object | pass |
| Submit the listing for review (`pending`) | pass |
| Regular user calls `admin_approve_listing` | refused, `42501` |
| Regular user writes to `user_roles` to become admin | refused, `42501` |
| Regular user calls `set_my_registration_no` | refused, `42501`, "Campus verification is not open yet…" |
| Unconfirmed account creates a listing | refused, `42501`, "Confirm your email address before you create a listing" |

One test upload object (`fa3f3361…/7f000000…/front.jpg`) was left in the
`listing-review` bucket by that probe: the SQL API refuses direct deletes on
`storage.objects`, so it can only be removed from the dashboard. It is not
attached to any listing.

### Not yet verified end to end on staging

The walkthrough with a **fresh account created in the browser** (sign-up →
login → create listing → upload photo) waits on email: without SMTP the
confirmation link never arrives. Everything in that path is proven in the SQL
suite, the smoke run and the staging probe above, but the browser round trip
itself has not been walked.

## Still needed before production

1. **Transactional email.** A real SMTP provider (Resend, Postmark, SendGrid…)
   configured in Supabase Auth → SMTP Settings, with a verified sender domain.
   Until then no confirmation link and no password reset can be delivered on
   any environment, so a public marketplace cannot open. Production also needs
   its redirect allow-list entry (`https://vikka.lk` and the final host).
2. **Cloudflare Pages rebuild** of the preview so it serves this build (the
   deployed preview is still the previous commit) — or use the sandbox preview
   above.
3. **Admin role for the owner's account**, once the email address is supplied.
4. Approval before merge / production deploy.
