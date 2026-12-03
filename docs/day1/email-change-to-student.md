# Switching a personal account to a student email

Day 1, 03 Dec 2026. For accounts that already exist with a personal address
and need a `student.cinec.edu` address to use the marketplace.

## The rule

An account may write to the marketplace when `auth.users.email_confirmed_at`
is set, `auth.users.email` is on the exact domain `student.cinec.edu`, and
`public.profiles.registration_no` is saved
(migration `20261203091000_student_eligibility.sql`).

The address changes only through Supabase Auth:

1. the signed-in user asks Auth to change the address
   (`supabase.auth.updateUser({ email })`, `PUT /auth/v1/user`);
2. Auth sends confirmation links by email;
3. the address changes when the links are opened.

Nothing else is supported. In particular:

- no `update` on `auth.users` from the SQL editor or a script;
- no `auth.admin.updateUserById` with `email_confirm`;
- no `auth.admin.generateLink` with the operator opening the links;
- no turning "Confirm email" off to skip a confirmation.

None of these is used anywhere in this repository. The SQL tests do set
`auth.users.email` directly, as a fixture inside a transaction that is rolled
back; that is a test shortcut, not a procedure.

## Project settings this assumes

| Setting (Authentication > Email) | Value | Why |
| --- | --- | --- |
| Confirm email | on | The rule reads `email_confirmed_at`. It is also what makes the two-link rule below apply. |
| Secure email change | on (`double_confirm_changes = true` in `supabase/config.toml`) | A link goes to the current address and to the new one, and both must be opened. |
| Email OTP Expiration | 1 hour by default | Both links expire this long after the request. |
| Site URL and redirect URLs | the app's own origin | The links return there. A `redirect_to` that is not allow-listed is ignored: Auth uses the page the request came from (`Referer`) and then the Site URL. |
| Emails sent | 2 per hour with the built-in email provider | A request is counted once against it, although it delivers two messages. Sign-up confirmations and password resets use the same budget. Custom SMTP raises the limit. |

The hosted settings were **not read** (the hosted project was paused). They
are part of the hosted checklist.

One behaviour to know, read from the GoTrue source on 03 Dec 2026 and not
verified on the hosted project: the second link is required only while
"Confirm email" is on. With "Confirm email" off, either link alone completes
the change. Keep "Confirm email" on.

## What the user does

1. Sign in to the app with the personal address. The app shows "Verification
   incomplete" and "This account must use a student.cinec.edu email address."
2. Start the change (see "How the change is started on Day 1").
3. Auth sends two emails built from the "Change email address" template
   (default subject "Confirm your new email address"): one to the **current**
   address and one to the **new** address. The account address does not change
   yet. The answer to the request shows the old address in `email` and the
   requested one in `new_email`.
4. Open **both** links within the expiry window.
   - After the first link the browser returns to the app with
     `#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email&sb=`
     and nothing has changed. The app does not show this text.
   - After the second link the address is the student address and the app
     opens signed in.
5. Sign in with the student address from now on. The password is unchanged.
6. In the app, save the registration number. It can only be saved by a
   confirmed student address, so this step comes after the change.
7. The dashboard shows "Verified student" and
   `public.my_marketplace_eligibility()` returns `eligible: true`.

What changes in the database: `auth.users.email` (and the identity record).
Listings, photos, requests and a registration number that was already saved
are untouched.

A pending change has no effect on eligibility. The rule reads the confirmed
address, so an account stays ineligible until the student address is
confirmed, and stays eligible until a change away from a student address is
confirmed.

## How the change is started on Day 1

There is no form for it in the app, and the Supabase dashboard cannot start an
email change for a user (it offers password recovery, magic link and
confirmation email only). The account owner starts it themselves, on their own
device, with the two requests below: paste them into the browser console of
the app's own origin.

```js
// 1. Sign in. The owner types the password; prompt() shows it on screen.
const url = "https://<project-ref>.supabase.co";
const key = "<publishable key>";              // VITE_SUPABASE_PUBLISHABLE_KEY
const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: key, "Content-Type": "application/json" },
  body: JSON.stringify({ email: "old@gmail.com", password: prompt("Password") }),
});
const session = await signIn.json();
if (!signIn.ok) throw session;

// 2. Ask Auth to change the address.
const request = await fetch(
  `${url}/auth/v1/user?redirect_to=${encodeURIComponent(location.origin + "/")}`,
  {
    method: "PUT",
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: "name@student.cinec.edu" }),
  },
);
const updated = await request.json();
if (!request.ok) throw updated;

console.log("current:", updated.email, "pending:", updated.new_email);
```

Check the status (`ok`), not an `error` field: a refused request answers with
`{"code": 422, "error_code": "email_exists", "msg": "..."}`, which has no
`error` key.

The publishable key is the one the app already sends from the browser; it is
not a secret. The same two calls with the client library:

```js
const { data, error } = await supabase.auth.updateUser(
  { email: "name@student.cinec.edu" },
  { emailRedirectTo: `${window.location.origin}/` },
);
```

The request needs a signed-in session: without one Auth answers `401`.

## Recovery

| Situation | What the user sees | What to do |
| --- | --- | --- |
| A link is older than Email OTP Expiration (1 hour by default) | The browser returns to the app with `#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired` | Request the change again. The new request replaces the earlier one. |
| Only one of the two links was opened | The app opens and nothing changed | Open the other link. A new request resets both. |
| The wrong new address was typed | Nothing changes until a link is opened | Request the change again with the right address. The earlier links stop working. |
| A second request right after the first | `429` "For security purposes, you can only request this after N seconds." | Wait for the interval (`max_frequency`, 1 minute by default on a hosted project) and request again. |
| A link expired and the new request is refused with `429` | "email rate limit exceeded" | The built-in email provider allows 2 Auth emails per hour for the project, shared with sign-up confirmations and password resets. Wait for the hour, or configure custom SMTP. |
| The new address already belongs to another account | `422` "A user with this email address has already been registered" | Use that account, or another address. |
| The current address can no longer be received, before the change is complete | The link sent to the current address cannot be opened | The change cannot be completed while "Secure email change" is on. See below. |
| The change completed to an address the user does not control | The account's address is the wrong one | Sign in with that address and the password, then request a change to the right address. That again needs the link sent to the current (wrong) address, so it needs the decision below. Reset the password if the account may be compromised. |

### When the current address cannot be received

Support cannot confirm on the user's behalf and must not edit `auth.users`.
Two ways out, in this order:

1. The user recovers access to the old mailbox and opens the link.
2. A project owner turns **Secure email change** off for the project, the user
   requests the change again and opens the single link sent to the new
   address, and the setting is turned on again. The new address is still
   confirmed by a link sent to it; nothing is confirmed by hand. While the
   setting is off, anyone with a stolen session could move an account's
   address without access to the old mailbox, so this needs a named
   approver, a short window and a note in the ticket.

## Limitations on Day 1

- No in-app form: the user cannot start the change from the app, and the
  dashboard cannot start it either. The two requests above are the way.
- The app shows the state ("Verification incomplete" and what is missing) but
  not the pending address, and it does not show the `#message=` text after
  the first link.
- The links expire after Email OTP Expiration, and the built-in email
  provider allows only 2 Auth emails per hour for the project, shared with
  every other Auth email.
- The registration number is not transferred: the user saves it after the
  student address is confirmed. A number that was already saved stays.
- An address that already has an account is refused.
- An admin account is not affected by the domain rule (it writes through the
  `admin` role), but the same flow works for it.

## What was verified, and where

Locally, against `tools/local-supabase` (real migrations on PGlite, the same
client library version 2.120.0):

| Check | Where | Result |
| --- | --- | --- |
| The request leaves the address unchanged and reports `new_email`; one link goes to each address | `src/smoke.ts`, group "Email change" | pass |
| The first link is accepted and changes nothing; the second completes the change | same | pass |
| A second request makes the earlier links stop working | same | pass |
| A pending change does not change eligibility | same | pass |
| After the change the account is eligible once the registration number is saved; it signs in with the new address | same | pass |
| The two requests of the console snippet, as plain `fetch` calls against the Auth API: sign-in, the request with `new_email`, the first link answered with the GoTrue message and no session, the second link, sign-in with the new address; a request without a session is refused with `401` and an address that already has an account with `422` | `src/smoke.ts`, group "Email change through the Auth API" | pass |
| The rule follows the account address: after a completed change to a personal address the account is not eligible and its listings and photos are untouched; changing back restores it | `supabase/tests/day1_student_eligibility.test.sql`, "Email change: the current confirmed address decides" | pass |

The local server models the Auth flow from the GoTrue source: two links, the
first answered with "Confirmation link accepted. Please proceed to confirm
link sent to the other email", the second applying the change. It does not
send mail, does not expire links, does not apply the rate limits and does not
check the redirect allow list.

Not verified:

- the hosted project: the two settings, the mail delivery, the templates, the
  link expiry, the rate limits and the redirect allow list;
- the console snippet in a browser (the same two HTTP requests were run
  against the local server).

The hosted steps are in `docs/day1/hosted-verification-checklist.md`.

## Sources

- Supabase docs: [`updateUser()`](https://supabase.com/docs/reference/javascript/auth-updateuser),
  [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates),
  [Rate limits](https://supabase.com/docs/guides/auth/rate-limits),
  [Users](https://supabase.com/docs/guides/auth/users),
  [Passwordless login](https://supabase.com/docs/guides/auth/auth-email-passwordless),
  [CLI config](https://supabase.com/docs/guides/local-development/cli/config).
- GoTrue source, read 03 Dec 2026: `internal/api/user.go` (the request,
  `email_exists`), `internal/api/mail.go` (two links, frequency limit, rate
  limit), `internal/api/verify.go` (first and second link, expiry, the
  redirect), `internal/models/user.go` and `internal/models/one_time_token.go`
  (`new_email`, a new request replacing the old one),
  `internal/mailer/templatemailer/templatemailer.go` (the two emails and
  their links), `internal/utilities/request.go` (the redirect),
  `internal/conf/configuration.go` (defaults).
