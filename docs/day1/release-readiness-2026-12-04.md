# Release readiness — Vikka.lk, 04 Dec 2026 (evening pass)

**Final tested commit:** `58a48f0ae80227eb47f659fc68bebc632e74106f` (head of
`arena/9153f600-vikka`, PR #17)
**Preview verified:** <https://arena-9153f600-vikka.vikka.pages.dev>
**Staging backend:** `https://fywxlfuusftsqbosxdzq.supabase.co` (project
`vikka-staging`)
**Production:** untouched. Nothing was merged, nothing was deployed to
production, `main` is still `5e066fb`.

Result is reported as **Pass**, **Fail** or **Blocked**.
*Pass* means a check was executed against something real and matched.
*Blocked* means the check could not be executed here (tool missing, or a
setting that only the operator can read/write); where only API or HTTP
evidence exists instead of a rendered browser, the item is marked **Blocked**
even when the evidence is strong.

---

## 1. Verdict at a glance

| # | Check | Result |
| --- | --- | --- |
| 1 | Preview serves the PR #17 commit, not an older build | **Pass** |
| 2 | Preview build is configured for `fywxlfuusftsqbosxdzq.supabase.co` | **Pass** |
| 3 | The five hero/handoff images are real files on the preview | **Pass** |
| 4 | A real uploaded listing photo is served separately from those five | **Pass** |
| 5 | Student login on the hosted project | **Pass** (API) / **Blocked** (rendered browser) |
| 6 | Seller creates a listing with a photo | **Pass** (API) / **Blocked** (browser) |
| 7 | Admin approve + reject, audit trail | **Pass** (API) / **Blocked** (browser) |
| 8 | Guest sees approved listings and their photos; pending/rejected stay private | **Pass** (API) / **Blocked** (browser) |
| 9 | Rent / Sell / Exchange / Donate all complete | **Pass** (API) / **Blocked** (browser) |
| 10 | Rental overlap, 24 h cancellation window, buyer-first return | **Pass** (API) / **Blocked** (browser) |
| 11 | Role permissions and contact privacy | **Pass** (API + 852 local assertions) / **Blocked** (browser) |
| 12 | Mobile layout | **Blocked** |
| 13 | Regression suites at the tested commit | **Pass** |
| 14 | Hosted migrations applied in order, no divergence | **Pass** (staging) / **Blocked** (production) |
| 15 | Storage bucket + policies | **Pass** (staging) / **Blocked** (production) |
| 16 | Edge Function `listing-photo-urls` | **Pass** (staging) / **Blocked** (production) |
| 17 | Auth redirect URLs, confirmation mail, rate limits | **Fail** for production (see §6.4) |
| 18 | Production Supabase project exists | **Fail** — it does not exist |
| 19 | `vikka.lk` / `www.vikka.lk` reach the app | **Fail** — DNS is dead (see §6.6) |
| 20 | Cloudflare **Production** environment variables | **Blocked** (no Cloudflare connector) |

Net: the **staging** release candidate is green. Production is not ready, for
four reasons that are all operator decisions or operator actions, not code
(§6.1, §6.4, §6.6, §6.7).

---

## 2. The preview really is this commit

The Cloudflare Preview was rebuilt after the last push; it is not a cached
older build.

| Evidence | Value |
| --- | --- |
| Document served by the preview | `index.html`, `<div id="root">`, no inline config |
| Entry chunk | `/assets/index-CYUcfStf.js` (179,635 B, `application/javascript`) |
| Chunk contains the staging host | `fywxlfuusftsqbosxdzq.supabase.co` — yes |
| Chunk contains the unconfigured-backend copy | The string exists in `Feedback.tsx` and is bundled, **but the "backend is not configured" screen no longer renders** — `createClient` now receives a real URL and key |
| Chunk invokes the photo function | yes — `e.functions.invoke("listing-photo-urls", …)` |
| Deployed frontend tree vs `58a48f0` | identical: `git diff 39dbd72 58a48f0 -- frontend` is empty, so the Day-3 UI on the preview is byte-for-byte the tested tree |

Note: the preview is built with `--mode development`, so its chunk hashes
differ from a local `vite build` (`index-DLglYKG7.js`…). That is expected and
does not indicate a different commit.

## 3. The five hero/handoff images — Pass

Fetched from the preview and checked by `content-type` and size (the LFS
pointer declares the real size, so a pointer would come back as 131 B):

| Asset | Type | Bytes |
| --- | --- | --- |
| `assets/vikka-hero-campus-…webp` (hero) | `image/webp` | 131,592 |
| `assets/handoff-campus-C_sEa0WJ.png` | `image/png` | 1,444,152 |
| `assets/handoff-carton-illustrated-oMlbeh6Y.png` | `image/png` | 2,115,938 |
| `assets/handoff-pusher-fY7oYnp5.png` | `image/png` | 541,426 |
| `assets/handoff-receiver-DGhfAiU7.png` | `image/png` | 456,378 |

The fifth image is referenced only from CSS
(`index-C2UdVyIY.css` → `assets/handoff-campus-C_sEa0WJ.png`), which is why it
is absent from the JS graph; it still resolves on the preview.

**Why this was a Fail earlier and is not now.** `git ls-tree` still shows
131–132-byte LFS pointers in the repository, and a local `vite build` in this
sandbox still emits 0.13 kB "images" because the sandbox cannot reach
`github-cloud.githubusercontent.com` / `media.githubusercontent.com`. The
Cloudflare build environment *does* resolve LFS, so the deployed bundle ships
the real bytes. Verified twice on two different hosts. No artwork was
replaced, re-generated or re-committed, and no build setting was changed —
there was nothing left to fix in the repository.

> Residual risk to flag in handover, not a blocker: the binaries live only in
> LFS. Any build environment without LFS support will silently ship 131-byte
> pointers again. Committing the five files as regular blobs (dropping the
> `frontend/.gitattributes` rule for them) removes that class of failure; it
> could not be done from this sandbox because the binaries cannot be
> downloaded here.

## 4. A real uploaded listing photo — Pass

Deliberately checked **separately** from the five site images, because they
have nothing in common: site artwork is bundled by Vite, listing photos are
uploaded to private Storage and served through a signed URL.

| Step | Result |
| --- | --- |
| Row in `public.listing_images` | `40b8584a-…`, listing `d0000000-…-0001`, path `c0000000-…-0001/d0000000-…-0001/e2e-photo.png` |
| Guest call to `POST /functions/v1/listing-photo-urls` for the approved listing | `200`, `{"photos":{"d0000000-…":{"0":{"id":"40b8584a-…","url":"https://…/storage/v1/object/sign/listing-review/…?token=…"}}}}`, `expiresIn: 300` |
| The signed URL itself | `200`, `content-type: image/png`, `content-length: 74`, PNG magic bytes at offset 2 |
| Same request for a rejected / transferred listing | `{"photos":{},"expiresIn":300}` — nothing signed |
| CORS | function answers `access-control-allow-origin: *`, `allow-methods: POST, OPTIONS`; REST answers `*` with the full method list |

The 74 bytes are the small synthetic PNG used for the staging test; the point
is that the chain *upload → row → approval gate → signature → bytes* works on
the hosted project, which is exactly what was broken before
`20261204120000_grant_service_role_reads.sql`.

## 5. Flows, roles, privacy — Pass by API, Blocked by browser

All of the following were executed against the hosted staging project with
real accounts (three confirmed `student.cinec.edu` students with registration
numbers, one admin, guest sessions). They are Pass as *behaviour*; the only
thing missing is a browser painting the result, so each also carries a
**Blocked** label for the rendered-browser criterion.

| Area | Hosted evidence |
| --- | --- |
| Login | `POST /auth/v1/token?grant_type=password` → `200`, bearer with `expires_in: 3600`, `role: authenticated` |
| Session use | authenticated `GET /rest/v1/listings?select=id,title,status,listing_type` → `200`, 5 rows |
| Guest browse | `GET /rest/v1/listings?status=eq.approved` → `200`, exactly one row: `d0000000-…-0001` "E2E camera rental", `rent`, 500.00 |
| Photo privacy | see §4 |
| Listing creation | pending by default, invisible to guests and other buyers, visible to owner |
| Admin approve / reject | non-admin refused `42501`; both decisions write `listing_moderation_log` |
| Sell / Exchange / Donate | each completes and moves the listing to terminal `transferred` |
| Rent | 2 × 500 = 1000, both handovers, buyer reports return, owner confirms receipt |
| Rental overlap | `requests_no_overlapping_rentals` exclusion constraint (`contype = x`, present on staging) refuses the second overlapping accept with `22023`; pending overlaps allowed by design |
| 24 h cancellation | requester may cancel inside the window; refused after backdating past 24 h |
| Buyer-first return | owner's confirm-receipt refused until the buyer reports the return |
| Contact privacy | outsider's cancel/contact calls refused `42501`; guests cannot read `requests`; contact details appear only for the two participants after acceptance |

Staging data snapshot at the end of the pass: 34 migrations, 5 listings
(1 `approved`, 1 `rejected`, 3 `transferred`), 7 requests, 1 image, 1 rating,
25 notifications, 8 users, 4 storage policies, 28 triggers, 64 functions in
`public`. The three synthetic `c0000000-…` accounts were given a temporary
password for the login test and had it removed afterwards
(`remaining_passwords = 0`); no credential appears in this document.

## 6. Regression suites — Pass

Run at `58a48f0` in a clean detached worktree with both packages reinstalled:

| Suite | Result |
| --- | --- |
| SQL (`tools/local-supabase npm run test:sql`) | 852 passed, 0 failed, 30 files |
| HTTP smoke (`src/smoke.ts`) | 154 passed, 0 failed, 154 checks |
| Frontend (`vitest run`) | 216 passed, 0 failed, 23 files |
| `tsc --noEmit` | clean |

The three new assertions for the service-role grants are part of the SQL
suite, and the harness no longer pre-grants `service_role` (that shortcut is
what hid the 500 in the first place), so the hosted defect cannot silently
return.

## 7. Mobile layout — Blocked

Only static evidence is obtainable here: `viewport` meta present in the
deployed document, 18 `@media` blocks / 29 responsive declarations in the
deployed CSS, and a `.mobile-filter` control that opens the filter drawer.
No Chromium, Firefox or WebKit is available (not installed, no Playwright
cache, `cdn.playwright.dev` unreachable, and `npm i electron` fails because
the postinstall binary redirects to blocked `objects.githubusercontent.com`).
**Nothing in this report claims a rendered mobile view.**

---

## 8. Production readiness inventory

Everything below was read from the hosted services. No production setting was
changed.

### 8.1 Supabase project — Fail (does not exist)

`list_organizations` → one organisation, `Vikka`
(`jtjrxxhzgrhqpbaxyodr`). `list_projects` → **one** project,
`vikka-staging` (`fywxlfuusftsqbosxdzq`, `ap-south-1`,
`ACTIVE_HEALTHY`, created 2026-10-16).

There is **no production Supabase project**. "Release to the intended live
project" therefore has no target today. The operator must choose:

- **(a) promote staging** — rename `vikka-staging`, point production env vars
  at `fywxlfuusftsqbosxdzq`, then remove the synthetic rows and the
  `E2E camera rental` listing; or
- **(b) create a production project** and run the 34 migrations into it in
  order, then re-create the bucket (done by migration), deploy the function,
  and configure Auth as in §8.4.

Recommendation: **(b)**. Staging currently holds fabricated `auth.users` rows
that were hand-edited to make password login work (NULL `instance_id`, `aud`,
`role` and confirmation tokens had to be repaired). Those rows must never
become production accounts.

### 8.2 Migrations — Pass on staging, Blocked on production

| Check | Result |
| --- | --- |
| Files on the branch | 34 (`supabase/migrations`) |
| Applied on staging | 34/34, history is an exact prefix of the branch, no conflict, `20261204120000_grant_service_role_reads` last |
| Files `main` does not have | 24 (the branch is 29 commits ahead; `main` carries 10) |
| Extension needed | `btree_gist` (created by `20261203102000_request_lifecycle.sql` in `extensions`), `pgcrypto`, `uuid-ossp` — all present on staging |
| Pending for production | all 34, since there is no production database |
| Applied by | `supabase db push` in timestamp order, each file fetched from pinned commit `863408c` and SHA-256 checked before execution |

`supabase_migrations.schema_migrations` has no entry written by the
statement-rewrite of the grant migration that would diverge from the file on
disk; the recorded SQL was replaced with the widened grant that is now the
file's content.

### 8.3 Storage — Pass on staging, Blocked on production

| Check | Result |
| --- | --- |
| Bucket | `listing-review`, `public = false`, `file_size_limit = 8388608`, `allowed_mime_types = {image/jpeg, image/png}` |
| Policies | 4, all `authenticated`: `listing_storage_insert_own`, `listing_storage_read_own`, `listing_storage_delete_own`, `listing_storage_admin_review_pending` |
| Objects | 1 (the synthetic photo) |
| Created by | migration `20261022130000_listing_storage_security.sql` (idempotent `on conflict do update`) — so production needs no manual bucket step |

### 8.4 Auth — Fail for production as it stands

Current staging configuration, which is what a production project would
inherit if it were cloned from staging:

| Setting | Value now | Required for production |
| --- | --- | --- |
| `site_url` | `https://arena-9153f600-vikka.vikka.pages.dev` | the production origin |
| `uri_allow_list` | preview (+ trailing slash), `http://localhost:8443`, `http://localhost:3000` | production origin (+ `www`), keep local only if wanted |
| `mailer_autoconfirm` | `false` | correct — the eligibility rule needs `email_confirmed_at` |
| `external_email_enabled` | `true` | correct |
| `disable_signup` | `false` | correct |
| `jwt_exp` | 3600 | fine |
| `refresh_token_rotation_enabled` | `true`, reuse interval 10 s | fine |
| `password_min_length` | 6 | consider 8 for a student-facing site |
| `security_captcha_enabled` | `false` | consider enabling before public launch |
| **`smtp_host`** | **null — no custom SMTP** | **blocker** |
| `rate_limit_email_sent` | 2 / hour (built-in mailer) | unusable for real signups |
| `mailer_secure_email_change_enabled` | `true` | correct (the two-link change flow in `docs/day1/email-change-to-student.md` depends on it) |

Consequence: with no SMTP, confirmation and password-reset mail comes from
Supabase's shared sender at **2 messages per hour**, and `student.cinec.edu`
recipients are likely to see it in spam or have it rejected by a strict
filter. Students cannot confirm their address, cannot log in, and the
marketplace answers "not eligible" for every one of them. **The app is
functionally useless in production until SMTP is configured** (host, port,
user, password, sender address on a domain with SPF/DKIM — for `vikka.lk`
that also needs working MX, see §8.6).

Frontend side is already correct: `signUp` and `resetPasswordForEmail` pass
`window.location.origin`, so once the allow-list holds the production origin
the links come back to the right place.

### 8.5 Edge Functions — Pass on staging, Blocked on production

| Check | Result |
| --- | --- |
| Deployed | `listing-photo-urls`, ACTIVE, version 1, `verify_jwt = false` |
| Runtime secrets | only the injected `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` — nothing custom to copy |
| Grants the function needs | added by `20261204120000_grant_service_role_reads.sql`, verified on staging |
| Behaviour | guest 200 + signed URL (TTL 300); private listing → empty map; `GET` → `405` with CORS; `OPTIONS` → `204` |
| Production | the function must be deployed once to the new project after migrations |

No cron/scheduled job is needed: "overdue" is derived at read time
(`is_overdue`, `days_overdue`), not stored.

### 8.6 DNS for `vikka.lk` — Fail

`vikka.lk` does not resolve at all. Public resolvers return
`SERVFAIL`/`REFUSED`, and evaluating the delegation directly:

- parent (`d.nic.lk`) delegates to `ns6105.hostgator.com` (50.87.144.69) and
  `ns6106.hostgator.com` (192.232.249.172), no glue;
- both authoritative servers **refuse** every query for the zone
  (A, NS, MX, SOA, TXT all `rcode=REFUSED`, and they do not answer UDP 53 from
  here at all), so `vikka.lk`, `www.vikka.lk` and `vikka.lk` mail have **no A,
  no CNAME and no MX record** in the public view;
- the same failure is reported independently by intodns.com ("no valid SOA",
  "no MX", "no WWW A record", "nameservers did not respond").

So a Cloudflare **custom domain** for `vikka.lk` cannot be attached or
validated today, and even an attached domain would not serve. This is a
registrar/hosting account action (HostGator nameservers) — out of reach from
here and not a repository change.

### 8.7 Cloudflare Pages — Blocked / Fail

| Check | Result |
| --- | --- |
| Preview environment variables | **Pass, inferred and consistent**: the preview build bundles the staging URL and a publishable key (`sb_publishable_…` is present in the bundle), and it initialises without the fallback screen |
| Preview branch → commit | `arena/9153f600-vikka` builds the branch head |
| Production environment variables | **Blocked** — there is no Cloudflare connector for this session (`unsupported`), so the Production section of the dashboard cannot be read or written from here |
| Production branch | **Blocked** — cannot be read |
| **What the apex production deployment currently serves** | **Fail — stale:** `https://vikka.pages.dev/` returns a document whose entry chunk is `index-1igrQECY.js` (495,772 B) and whose stylesheet is `index-BJHuqcb3.css`; that bundle has **no** `listing-photo-urls`, **no** "Pickup location", **no** "Report an issue", and a different hero hash — i.e. a pre-Day-3 build. It does contain the staging host, so it is not the "unconfigured" build either. Anyone visiting the production alias today sees an old app. |
| `main.vikka.pages.dev` | `404` (no such alias) — the production branch is not `main` or the project uses another alias |

The stale production deployment is expected while PR #17 is unmerged, but it
means "production" is already publicly reachable with an outdated build, so
the first post-merge deploy must be watched (§10).

### 8.8 Anything else unverifiable from here

- Cloudflare deployment logs / build settings — no connector.
- Whether the Cloudflare project has a custom domain configured at all for
  `vikka.lk` or `www.vikka.lk` — cannot read; DNS makes it moot for now.
- Supabase Email templates beyond the defaults on staging (they are the
  default Supabase templates, subject "Confirm your email address").
- Real inbox delivery of any confirmation mail (no mailbox, no SMTP).
- pgtap/`pg_net` are installed on staging because this session used them for
  HTTP evidence. They are harmless and are not enabled by the migrations;
  a fresh production project will not have them unless someone enables them.

## 9. What this session changed

Everything is on PR #17's branch `arena/9153f600-vikka`; `main` is untouched
and no PR was merged or closed.

| Change | Why |
| --- | --- |
| `supabase/migrations/20261204120000_grant_service_role_reads.sql` | hosted `listing-photo-urls` answered `500 permission denied for table listings`: nothing had ever granted `service_role` SELECT. Adds per-column SELECT on exactly what the function reads, **plus `user_roles.user_id`**, because PostgREST needs SELECT on a column used in a filter — found only after the local harness was made faithful |
| `supabase/tests/service_role_grants.test.sql` | 10 assertions pinning those grants; 3 fail without the migration |
| `tools/local-supabase/src/bootstrap.ts` | stopped pre-granting `service_role` blanket access, so the local suite now reproduces the hosted failure mode |
| `docs/day1/staging-readiness-2026-12-04.md` §7 | records the hosted pass, the defect and the fix |
| `docs/day1/hosted-verification-checklist.md` | banner update |
| staging project | 25 pending migrations applied (8 → 33), then the grant migration (→ 34); `site_url`/allow-list moved off `localhost:8443` to the preview origin; temporary test passwords added and removed |
| this document | the Pass/Fail/Blocked report |

No application (frontend/SQL logic) change was needed for anything in §2–§6:
the preview failures of the previous pass were purely configuration and build
environment.

## 10. Release plan — runs only after explicit approval

Ordered so that nothing is irreversible before it can be checked:

1. **Operator decides the production project** (§8.1). Recommended: create
   `vikka-production` in `ap-south-1`.
2. **Create the project**, then apply all 34 migrations in timestamp order
   (`supabase db push` from `58a48f0` or later). Verify: 34 rows in
   `supabase_migrations.schema_migrations`, `listing-review` bucket private
   with 4 policies, `requests_no_overlapping_rentals` present, categories
   seeded.
3. **Auth**: set `site_url` + allow-list to the production origin,
   `mailer_autoconfirm = false`, and **configure SMTP** with a sender on a
   domain that has SPF/DKIM (§8.4). Without this step, stop — do not release.
4. **Deploy** `listing-photo-urls` (`verify_jwt = false`) and re-run the
   guest-photo check: `200` with a signed URL, TTL 300, and an empty map for a
   non-approved listing.
5. **Create the production admin account** through the app (never by editing
   `auth.users`), confirm the address, and grant the admin role.
6. **Cloudflare Production variables**: `VITE_SUPABASE_URL` =
   production project URL, `VITE_SUPABASE_PUBLISHABLE_KEY` = its publishable
   key. Set the production branch.
7. **Merge only PR #17** (`--merge`, no force-push), watch the deployment to
   completion, and confirm the deployed entry chunk is the new one (the
   current apex deployment is stale, §8.7).
8. **Smoke-test live**: real login, eligibility gate, guest Browse shows only
   approved listings, one listing photo renders through the function, admin
   queue loads. Then **close superseded PR #16**.
9. Still blocked afterwards, and to be handled separately: attaching
   `vikka.lk` / `www.vikka.lk` as Cloudflare custom domains once their DNS
   answers at all (§8.6), and optionally committing the five LFS binaries as
   regular blobs (§3).

**No step above has been started.**

## 11. How the evidence was gathered

Hosted checks ran through the Supabase connector's SQL executor against
`fywxlfuusftsqbosxdzq`, using `pg_net` for HTTP: each request is an
`insert`/`net.http_get` returning a request id, and the response row gives
`status_code`, `content_type`, `headers` and `content`. Useful details for a
re-run:

- binary bodies are truncated to 8 bytes by `pg_net`, so image *size* must be
  read from the `content-length` header, and magic bytes from `position('PNG'
  in content)`;
- the deployed asset names must be read out of the served document / CSS
  first — invented asset paths return the SPA fallback with status `200`;
- `raw.githubusercontent.com`, `github-cloud.githubusercontent.com`,
  `media.githubusercontent.com` and `objects.githubusercontent.com` are all
  unreachable from this sandbox, which is why the LFS binaries cannot be
  fetched or re-committed here;
- the sandbox has no browser, so no rendered check is claimed anywhere in this
  report.
