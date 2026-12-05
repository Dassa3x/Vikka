# Resend, production setup and release testing — 04 Dec 2026

**Final tested commit:** `58a48f0ae80227eb47f659fc68bebc632e74106f` (PR #17 head,
`arena/9153f600-vikka`)
**Preview:** <https://arena-9153f600-vikka.vikka.pages.dev>
**Staging Supabase:** `fywxlfuusftsqbosxdzq` (`vikka-staging`)
**Production Supabase:** **`vbaonyuafhdackzemgtf`** (`vikka-production`, ap-south-1,
created 2026-12-04, Free plan) — created in this pass
**`main`:** still `5e066fb`. PR #17 and PR #16 both **open**. Nothing merged,
nothing deployed to Cloudflare Production.

Pass = executed here and matched. Fail = executed and did not match.
Blocked = could not be executed from here (no dashboard access, or a tool that
does not exist in this environment).

---

## 1. Verdict

| Check | Result |
| --- | --- |
| PR #17 head confirmed before changes | **Pass** — `58a48f0`, mergeable, `main` untouched |
| Preview still serves that commit | **Pass** — `index-CYUcfStf.js`, contains the staging host and the Day-3 UI |
| All five hero/handoff images on the preview | **Pass** — real bytes (131,592 / 1,444,152 / 2,115,938 / 541,426 / 456,378) |
| `vikka-production` exists, ref recorded | **Pass** — `vbaonyuafhdackzemgtf` |
| 34 migrations applied to production, in order | **Pass** — hash-verified, 34/34, history recorded |
| Production schema matches staging | **Pass** — 64 functions, 28 triggers, 4 storage policies, 18 public policies, overlap constraint, bucket |
| Production Storage bucket + policies | **Pass** — `listing-review` private, 8 MiB, jpeg/png, 4 policies |
| `listing-photo-urls` deployed to production | **Pass** — ACTIVE, `verify_jwt=false`, guest 200 + signed URL, pending → empty |
| Production Auth redirects (Site URL, allow-list) | **Pass** — `https://vikka.lk` + `www` + the preview URL |
| Production email confirmation still required | **Pass** — `mailer_autoconfirm=false`; student-email rule untouched |
| Student-email requirement intact in production | **Pass** — `is_student_email` present, `student.cinec.edu` enforced in DB and UI |
| Local regression suites at `58a48f0` | **Pass** — SQL 852/0, frontend 216/0, smoke 154/0, `tsc` clean |
| Resend domain `auth.vikka.lk` added and Verified | **Fail / Blocked** — no Resend connector, no Cloudflare connector; also impossible because `vikka.lk` DNS is dead (see §4) |
| Resend SMTP on `vikka-production` | **Blocked** — the connector exposes no SMTP write; needs the dashboard, and needs a verified domain first |
| Confirmation + reset email delivered and links opened | **Blocked** — needs both of the above, plus a mailbox |
| Seller/Admin/Buyer browser walkthrough on the preview | **Blocked** — no browser can be installed in this sandbox (§6) |
| Mobile layout rendering | **Blocked** — same reason |
| Cloudflare Production variables / production branch | **Blocked** — no Cloudflare connector |

**Net: the production *backend* is built, correct and verified. Production
*email* is the one thing that is still entirely unbuilt, and it is blocked on
DNS that is outside this environment.**

---

## 2. What was done to production this pass

Nothing was done to production before `vikka-production` was confirmed
missing and then created; no existing project was touched.

### 2.1 Project created

`create_project` → `vikka-production`, organisation `Vikka`
(`jtjrxxhzgrhqpbaxyodr`), region `ap-south-1`, Free plan.
**Ref: `vbaonyuafhdackzemgtf`.** The database password was generated here and
is deliberately **not** recorded in this repository; if it is needed, reset it
from the dashboard rather than recovering it from chat or logs.

### 2.2 Migrations: 34/34, hash-pinned

The migrations were **not retyped**. Each of the 34 files was fetched by the
database itself from the pinned commit
`https://raw.githubusercontent.com/Dassa3x/Vikka/58a48f0…/supabase/migrations/`,
its **SHA-256 was compared with the reviewed file in the repository** (all 34
matched, `hash_ok = true`), and only then was it executed. Applied in one
transaction, in timestamp order, inside a temporary helper schema that was
dropped afterwards (verified: `vikka_mig` gone, `pg_net` dropped).

Then `supabase_migrations.schema_migrations` was created with the same 34
`version` / `name` rows that staging holds, so `list_migrations` shows the same
history on both projects — otherwise a later `supabase db push` would have
tried to replay everything.

Post-apply verification against staging's shape:

| Object | Production | Staging |
| --- | --- | --- |
| `public` functions | 64 | 64 |
| triggers (non-internal) | 28 | 28 |
| `public` RLS policies | 18 | 18 |
| storage policies | 4 | 4 |
| `requests_no_overlapping_rentals` | present | present |
| `listing-review` bucket | present, private | present, private |
| `categories` rows | 10 | 10 |
| `btree_gist` | present | present |

Production data left behind: **0 users, 0 listings, 0 listing images,
10 categories**. One storage row remains from the smoke test — see §3.3.

### 2.3 Auth

| Setting | Value now |
| --- | --- |
| `site_url` | `https://vikka.lk` (was the `http://localhost:3000` default) |
| `uri_allow_list` | `https://vikka.lk`, `/`, `https://www.vikka.lk`, `/`, and the preview URL + `/` (was **empty**) |
| `mailer_autoconfirm` | `false` — confirmation is required, as the eligibility rule needs |
| `external_email_enabled` / `disable_signup` | `true` / `false` |
| `jwt_exp` | 3600 |
| `password_min_length` | 6 (the UI enforces 8 on reset) |
| `smtp_host` | **null** — the blocker in §4 |

The redirect list is correct for this app: `signUp` and
`resetPasswordForEmail` send `window.location.origin`, `@supabase/supabase-js`
2.118 defaults to `flowType: "implicit"` (read from the package, not assumed),
so links return tokens in the URL **hash**, which Auth-js consumes on
initialisation while `#type=recovery` is what drives the reset screen. Keeping
the URL path at `/` is therefore right; moving redirects to `/reset` would have
broken the hash router.

### 2.4 Edge Function

`listing-photo-urls` deployed to production: **ACTIVE**, version 1,
`verify_jwt = false`. It is the same single-file bundle the staging runtime
uses (`_shared/listing-photo-urls.ts` + `index.ts`), rebuilt here from the
committed sources so nothing was retyped.

Verified on production with real HTTP through `pg_net`:

| Request | Result |
| --- | --- |
| Guest `GET /rest/v1/listings?status=eq.approved` | `200`, the approved smoke listing |
| Guest `POST /functions/v1/listing-photo-urls` (approved listing) | `200`, signed URL for `…/smoke-photo.png`, `expiresIn: 300` |
| Guest `POST …` (pending listing) | `200`, `{"photos":{},"expiresIn":300}` |
| Any request before the grant migration existed | was `500 permission denied for table listings` on staging — the fix is in this branch and is confirmed working in production |

### 2.5 Storage

`listing-review` created by migration: **private**, `file_size_limit`
8,388,608, `allowed_mime_types` `{image/jpeg, image/png}`, four
`authenticated` policies (`insert_own`, `read_own`, `delete_own`,
`admin_review_pending`). No manual step was needed.

---

## 3. What is *not* finished on production

### 3.1 Email — the real blocker

To send Vikka's confirmation and reset mail through Resend, three things must
be true, and none of them can be established from this environment:

1. **A verified Resend domain.** The connector list for this session contains
   **no Resend connector** (`unsupported`), and there is also **no Cloudflare
   connector**, so neither dashboard is reachable from here. The user is signed
   in to Resend in Edge — that session lives in their browser, not here.
2. **Working DNS for `vikka.lk`.** Even with dashboard access, the records
   Resend wants cannot be *published* or *validated* today. See §4.
3. **A mailbox** to receive and open the two links.

So the SMTP settings (`smtp.resend.com` : 465, user `resend`, password = a
Resend API key) could not be entered, and the API key must not be sent to me
in chat in any case. The exact click path for the user is in §5.

### 3.2 Smoke-test residue

One storage object remains in `vikka-production`:

```
listing-review/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/smoke-photo.png
```

The listing row, the image row and the smoke user were all deleted; the
object cannot be removed from the SQL editor because hosted Storage installs a
`protect_delete` trigger (`Direct deletion from storage tables is not allowed`)
and the API role may not disable it. **Delete it from Dashboard → Storage →
`listing-review`** — it is a 74-byte grey square, harmless, but should not
stay in a production bucket before launch.

### 3.3 Admin account

No production user exists yet, which is correct. The admin must be created
through the app: sign up with a `student.cinec.edu` address, confirm the email,
save the registration number, then grant the role once:

```sql
insert into public.user_roles (user_id, role)
values ('<that user id>', 'admin') on conflict do nothing;
```

This is deliberately left to the operator: it needs a working mailbox (§4),
which does not exist yet.

---

## 4. `vikka.lk` DNS — Fail, and it blocks Resend

This is the root cause of the email blocker, so it is worth stating precisely.

| Query | Result |
| --- | --- |
| parent delegation (`d.nic.lk`) | `ns6105.hostgator.com` (50.87.144.69), `ns6106.hostgator.com` (192.232.249.172) |
| A / NS / MX / SOA / TXT / CNAME for `vikka.lk` | **REFUSED** by both authoritative servers |
| UDP 53 to either server from here | times out |
| independent checker (intodns) | "no valid SOA", "no MX records", "no A record for www", "DNS servers did not respond" |
| `auth.vikka.lk` (the Resend subdomain) | REFUSED — same zone, so no records resolve |

The domain is delegated to HostGator nameservers that are not answering
authoritatively, so the zone is effectively **lame** in the public DNS. Two
consequences:

- **No Resend record can be verified** until the zone answers. Adding
  `resend._domainkey.auth.vikka.lk`, `send.auth.vikka.lk` (MX) and the
  `_dmarc`/SPF TXT records to a zone nobody serves changes nothing.
- **`vikka.lk` cannot be attached to Cloudflare Pages** either, so the custom
  domain requested for launch is not attachable today.

Two ways to fix it, both operator actions:

- **(a) Move the zone to Cloudflare** (`vikka.lk` → Cloudflare → Add site →
  copy the two assigned nameservers → change the nameservers at the `.lk`
  registrar to them). This also gives you the zone that Cloudflare Pages needs
  for the custom domain, and it preserves mail/web records as long as they are
  re-created before the switch.
- **(b) Keep HostGator**, and get those two nameservers answering again (or
  move the zone to HostGator's working nameservers) at the registrar, then add
  the Resend and Pages records there.

Until one of those is done, the site cannot be at `vikka.lk`, and production
email cannot be verified.

---

## 5. Exactly what is needed from the operator

Do these in this order; each one unblocks the next.

**5.1 Fix the `vikka.lk` zone (blocks everything else).** Whichever route in
§4 you choose, the end state must be: `vikka.lk` and `www.vikka.lk` resolve,
and the zone is editable in the same place you will add Resend's records.

**5.2 Create the Resend sending domain.**

1. Resend → **Domains** → **Add Domain**.
2. Domain: `auth.vikka.lk`. Region: whatever is nearest (Resend will show the
   records either way).
3. Resend now lists the records. Add **exactly** those, and nothing else:
   - an **MX** record (usually `send.auth.vikka.lk` → `feedback-smtp.<region>.amazonses.com`, priority 10)
   - a **TXT/SPF** record on the same `send.` name
   - a **TXT** record `resend._domainkey.auth.vikka.lk` (the DKIM key)
   - optionally a **TXT** `_dmarc.auth.vikka.lk`
   Do **not** touch the existing website A/CNAME records or the incoming-mail
   MX on `vikka.lk` itself — the sending domain is a subdomain on purpose.
4. Back in Resend, press **Verify**. Wait for the domain line to read
   **Verified** (DKIM can take a few minutes after the zone answers).
5. Sender: `Vikka <no-reply@auth.vikka.lk>`.

Free plan is enough: 3,000 messages/month, 100/day, one domain. Siteground
does not need any paid add-on for this.

**5.3 Create the SMTP key.** Resend → **API Keys** → **Create API Key**, name
it `vikka-supabase-smtp`, permission **Sending access**, domain
`auth.vikka.lk`. Copy it once — Resend will not show it again.

**5.4 Enter it in Supabase (production only).** Supabase Dashboard →
project **vikka-production** (`vbaonyuafhdackzemgtf`) → **Authentication** →
**Emails** → **SMTP Settings** → *Enable custom SMTP*:

| Field | Value |
| --- | --- |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | the `re_…` key from 5.3 |
| Sender email | `no-reply@auth.vikka.lk` |
| Sender name | `Vikka` |

Save. Do this **only** on `vikka-production` — staging keeps working as it is.
Do not paste the key into this chat, a commit, an environment variable, or a
`VITE_` value.

**5.5 Tell me when 5.2 shows Verified and 5.4 is saved**, and give me an
eligible test mailbox (any `student.cinec.edu` address that is not the admin's)
so I can drive a real signup and password reset and check the two links.

**5.6 Cloudflare Production settings** (needed at release, not before):

- **Variables and Secrets → Production**: `VITE_SUPABASE_URL` =
  `https://vbaonyuafhdackzemgtf.supabase.co`, `VITE_SUPABASE_PUBLISHABLE_KEY` =
  the publishable key of `vikka-production` (`sb_publishable_JhEvx…`, read
  from the project's API settings; it is public by design, but set it in the
  dashboard rather than committing it).
- **Production branch** = `main`, so merging PR #17 is what deploys.
- Custom domain `vikka.lk` / `www.vikka.lk` — only after §5.1.

---

## 6. Release testing on the preview — what is still Blocked

Browser checks remain impossible in this sandbox, and I want to be exact about
why, because it is not for lack of trying:

- No Chromium/Firefox/WebKit is installed, and there is no Playwright cache.
- `cdn.playwright.dev`, `playwright.download.prss.microsoft.com` and
  `storage.googleapis.com` are all unreachable.
- An npm-packaged Chromium (`@sparticuz/chromium`) *downloads* fine from the
  npm registry, but the binary needs `libnspr4.so` / `libnss3.so`, which this
  image does not have; `apt-get update` cannot reach `deb.debian.org` either,
  so they cannot be installed. A second npm-packaged Chromium (`@zshot`,
  CEF-based) fails on the same missing NSS libraries.

What is verified without a browser, for the Day-3 surface that matters to
release:

- the deployed bundle at `58a48f0` contains the staging host, the photo
  function call, and the Day-3 copy ("Pickup location", "Report an issue",
  rental/overdue strings) — i.e. the preview is not an older build;
- all five site images are served as real files;
- the whole photo pipeline (upload → row → approval gate → signature → bytes)
  works on **production**, not just staging;
- the flows themselves (listing creation, approve/reject, Rent/Sell/Exchange/
  Donate, overlap, 24 h cancel, buyer-first return, contact privacy) are
  covered by 852 SQL assertions and 154 HTTP smoke checks that pass at this
  commit, and were walked through by API on staging in the previous pass.

A real rendered walkthrough (Seller posts with a photo → Admin approves →
Guest sees listing + photo → Buyer completes) and the mobile layout still need
a browser. **Please run those in the preview yourself, or approve the release
with them marked as not-rendered** — the API evidence covers the same rules.

---

## 7. Release checklist for the approval step

When you approve, this is the order I will follow, and nothing before it:

1. Confirm Cloudflare **Production** variables point at
   `vbaonyuafhdackzemgtf` (§5.6) — I cannot read them; you confirm, or paste a
   screenshot.
2. Merge **PR #17 only** (`--merge`, no force-push) — or hand me the admin
   click if branch protection blocks it; I will not change protection.
3. Watch the production deployment, confirm the new entry chunk is served
   (the current apex deployment is still a pre-Day-3 build).
4. Live smoke: login, eligibility gate, guest Browse, a listing photo, admin
   queue.
5. Email smoke (once §5.2–5.4 are done): signup confirmation and password reset
   both arrive and both links open the right screen.
6. Only after 3–5 pass: **close PR #16**.

Still open after release: attach `vikka.lk` once the zone answers (§4), delete
the leftover smoke object (§3.2), create the admin account (§3.3), and
optionally commit the five LFS images as regular blobs so a build environment
without LFS cannot silently ship 131-byte pointers again.
