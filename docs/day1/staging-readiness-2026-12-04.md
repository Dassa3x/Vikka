# Staging readiness check — 04 Dec 2026

**Tested commit:** `39dbd72d4f072843122316dd00c14008bc1ead00` (head of
`arena/9153f600-vikka`, PR #17). No source code was changed in this pass; this
document records what was re-verified, what is blocked and the exact operator
actions needed to finish staging.

**Staging host:** `https://fywxlfuusftsqbosxdzq.supabase.co` (project
`vikka-staging`)
**Preview:** `https://arena-9153f600-vikka.vikka.pages.dev`, private bucket
`listing-review`

## 1. What this pass confirmed

| Check | Result | Evidence |
| --- | --- | --- |
| PR #17 head is the last verified commit | Pass | `origin/arena/9153f600-vikka` = `39dbd72…`; nothing newer on the branch |
| Branch is 27 commits ahead of `main` (`5e066fb`), no divergence | Pass | `git rev-list --left-right --count` = `0 27` |
| 23 migrations on the branch, applied locally in order | Pass | `supabase/migrations`, `npm run test:sql` |
| SQL suite | **842 passed, 0 failed, 29 files** | `tools/local-supabase npm run test:sql` |
| Frontend suite | **216 passed, 0 failed, 23 files** | `frontend npx vitest run` |
| HTTP smoke suite | **154 passed, 0 failed** | `tools/local-supabase npx tsx src/smoke.ts` |
| `VITE_SUPABASE_URL` reaches the exact staging host in a production build | Pass | build with the variable set bundles `fywxlfuusftsqbosxdzq.supabase.co`; see §3 |
| Preview serves real hero/handoff artwork | **Fail** | deployed `vikka-hero-campus-DEkgC5Fm.webp` is the 131-byte LFS pointer; local `vite build` emits the same 0.13 kB assets |
| Preview reaches the staging backend | **Blocked** | deployed build renders "The marketplace backend is not configured…", so it was built without the two `VITE_` variables |
| Hosted migrations applied in order | **Pass** | 25 pending applied (8 → 33), plus a follow-up grant; history matches the branch exactly |
| Storage bucket + policies | **Pass** | `listing-review` private, 8 MiB, jpeg/png, policies at folder depth 2 |
| `listing-photo-urls` deployed | **Pass** | ACTIVE, `verify_jwt = false`, guest request returns a signed URL (TTL 300) |
| End-to-end flows on staging | **Pass** | Rent/Sell/Exchange/Donate completed, overlap + 24h window + buyer-first return enforced |
| Seller/Buyer/Admin/Guest pass on the deployed preview | **Blocked** | the preview still has no backend and broken artwork; the same flows were verified against staging through the API instead (§7) |
| Browser e2e (`npm run test:e2e`) | **Blocked** | `npx playwright install chromium` still fails: `cdn.playwright.dev` is outside the egress allow list |

The three local suites reproduce the previous baseline exactly
(216 / 842 / 154), so the open work is entirely environmental, not a code
regression.

## 2. Blocker A — hosted Supabase is unreachable from the agent sandbox

Two independent reasons, both outside the repository:

1. The **Supabase connector is not connected** to this session
   (`list_connector_tools` → `{"status":"disconnected"}`), and there is no
   Cloudflare connector either (`unsupported`).
2. The sandbox egress allow list is `github.com`, `codeload.github.com`,
   `api.github.com`, `registry.npmjs.org`, `pypi.org`. A plain request to
   `https://fywxlfuusftsqbosxdzq.supabase.co/rest/v1/` fails at the TLS layer
   (`SSL_ERROR_SYSCALL`), and the `supabase` CLI, `psql` and Docker are not
   installed.

Because the hosted **migration history cannot be read**, no migration was
applied and none should be applied blind. `docs/day1/hosted-verification-checklist.md`
already documents the 23-file order, the object checks and the backfill
verification; nothing in it has ever been run against a hosted project.

### What the operator must do (or connect the app so the agent can)

**A1. Read the migration history before applying anything.**

    supabase link --project-ref fywxlfuusftsqbosxdzq
    supabase migration list

Compare the `Remote` column with the 23 files in
`docs/day1/hosted-verification-checklist.md` §1.

- **Stop** if a timestamp appears in `Remote` that is not one of those 23
  files: that is the history conflict the brief says to pause on.
- **Stop** if the early files (`20261018182010` … `20261029150000`) are
  missing from `Remote` while later ones are present — the branch assumes
  `main`'s ten migrations are already applied.
- Only when the `Remote` column is a prefix of that list, apply in order:

      supabase db push --dry-run
      supabase db push

Then run §2 (objects), §3 (`supabase test db`), §8 (backfill: the count must
be `0`) of the checklist.

**A2. Storage.** The bucket is created by migration
`20261022130000_listing_storage_security.sql` (`listing-review`, private,
8 MiB, `image/jpeg` + `image/png`). Confirm after the push that it exists and
is **not** public:

    select id, public, file_size_limit, allowed_mime_types
    from storage.buckets where id = 'listing-review';

Expected: one row, `public = false`. Do not create the bucket by hand — the
migration owns it.

**A3. Deploy the Edge Function.**

    supabase functions deploy listing-photo-urls

`supabase/config.toml` sets `verify_jwt = false` for it, which guests need.
If the dashboard is used instead, set *Enforce JWT verification* to **off**.
`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are
injected automatically; no extra secrets are required. Smoke-test after:

    curl -i -X POST "https://fywxlfuusftsqbosxdzq.supabase.co/functions/v1/listing-photo-urls" \
      -H "Authorization: Bearer <staging publishable key>" \
      -H "Content-Type: application/json" \
      -d '{"listingIds":["00000000-0000-4000-8000-000000000000"]}'

Expected: `200` with `photos` and `expiresIn` (the unknown id simply has no
photos). `0` or `51` ids, or a non-UUID, must return `400`.

**A4. Auth settings** (checklist §5): "Confirm email" **on**, "Secure email
change" on, and add `https://arena-9153f600-vikka.vikka.pages.dev` to the
redirect allow list. The app asks for
`emailRedirectTo = ${window.location.origin}/` on sign-up and password reset,
so without that entry the confirmation and recovery mails point at the wrong
origin.

## 3. Blocker B — the Cloudflare Preview has no `VITE_` variables

The deployed page renders the not-configured notice from
`src/components/Feedback.tsx`. `src/lib/supabase.ts` reads
`import.meta.env.VITE_SUPABASE_URL` and
`import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY`, which Vite only inlines at
**build** time — so the variables must be present in the environment that
builds the preview, and the preview must be rebuilt afterwards.

### What the operator must do

1. Cloudflare dashboard → **Workers & Pages** → the `vikka` Pages project →
   **Settings** → **Variables and Secrets** → **Preview** environment → add
   (as plain-text variables, **not** secrets, because Vite inlines them into
   the public bundle anyway):

   | Name | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | `https://fywxlfuusftsqbosxdzq.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | the staging **publishable / anon** key |

   Never put the service-role key in a `VITE_` variable — it would ship to the
   browser. Do not paste either value into this chat or a log.

2. **Rebuild** the preview (Deployments → the `arena/9153f600-vikka` preview →
   *Retry deployment*, or push the follow-up commit in this branch).

3. Confirm afterwards:

   - the "marketplace backend is not configured" notice is gone;
   - the browser's network panel shows `GET`/`POST` to
     `https://fywxlfuusftsqbosxdzq.supabase.co/rest/v1/...`, `/auth/v1/...`
     and `/functions/v1/listing-photo-urls` — **not** to a `/sb` path (that
     proxy is only for the local harness).

I verified locally that a production build with the two variables set does
inline the exact staging host into the bundle, so step 1 plus step 2 is
sufficient; no code change is required for this.

If the preview build cannot be given those variables in the dashboard, the
only repository-side alternative would be a runtime-loaded config file
(`/config.json` fetched at start-up) — that is a design change, not a fix, and
was **not** made here.

## 4. Blocker C — the five hero/handoff images are still LFS pointers

`frontend/src/assets/vikka-hero-campus.webp`, `handoff-campus.png`,
`handoff-carton-illustrated.png`, `handoff-pusher.png` and
`handoff-receiver.png` are Git LFS pointers (131–132 bytes) in every ref of
this repository. `frontend/.gitattributes` sends them to LFS.

What this pass established:

- The **objects do exist on GitHub's LFS server** — the batch API returns a
  signed download href for the real 131,592-byte hero
  (`oid sha256:aaf0b19…`). So the artwork is recoverable; it is not lost.
- The download href points at `github-cloud.githubusercontent.com` (and
  `media.githubusercontent.com` for raw media), both outside the sandbox
  allow list, and `git-lfs` is not installed. `api.github.com`'s blob endpoint
  only returns the 131-byte pointer blob. A `codeload` tarball of the branch
  contains the pointer files, never the binaries.
- The committed screenshots show the consequence
  (`docs/day1/screenshots/01-home-guest.png`: the hero and the two floating
  cards fall back to alt text), and the built bundle ships them as 0.13 kB
  assets.

**Nothing was replaced or invented.** Recover the originals from a machine
with unrestricted network:

    git lfs install
    git lfs pull --include="frontend/src/assets/*"

then commit the five real files (or, if the artwork is being re-exported,
replace them in a normal commit and drop the LFS rule for them). Until then
the preview hero and "Choose your way" cards stay broken.

## 5. What still cannot be reported as Pass

Everything that needs the deployed preview with a live backend:

- login for Seller / Buyer / Admin / Guest, listing creation with photos,
  admin approval and rejection, public visibility of approved listings;
- completion of Rent, Sell, Exchange and Donate;
- rental overlap (the DB `requests_no_overlapping_rentals` exclusion
  constraint plus the `listing_booked_ranges` guard), the 24-hour
  cancellation window, and buyer-first return confirmation — these pass in the
  local harness (`request_lifecycle`, `cancellation_window`, `return_order`,
  `completed_item_availability` test files) but were not exercised on staging;
- pending-photo privacy and contact visibility on the hosted project;
- the mobile layout and the five hero/handoff images on the real preview.

Once §2–§4 are done, the pass should use
`docs/day1/hosted-verification-checklist.md` §6 (one manual pass with real
accounts) against `https://arena-9153f600-vikka.vikka.pages.dev`, with the
tested commit recorded as `39dbd72` plus any follow-up fixes.

## 6. Merge blockers

1. Hosted migrations not applied / history not verified (§2, A1).
2. Edge Function `listing-photo-urls` not confirmed deployed (§2, A3).
3. Preview built without `VITE_SUPABASE_URL` /
   `VITE_SUPABASE_PUBLISHABLE_KEY` (§3).
4. Five hero/handoff images are LFS pointers in the deployed build (§4).
5. The full Seller/Buyer/Admin/Guest pass on the deployed preview (§5).

PRs #16 and #17 stay open.


## 7. What the 04 Dec session changed on staging (second pass)

The Supabase connector became available, so the hosted checks in §2 below were
run for real.

**Applied.** `supabase migration list` showed 8 of the branch's 33 migrations.
The remote history was a clean **prefix** of the branch — the safe case, no
conflict — so the 25 pending files were applied in timestamp order. Because the
PR's migrations are public in this repository and staging is a throwaway
project, the database fetched each file from the pinned commit
`863408c34733f4e6f93a21c68a672b01a63aecfc` and verified its **SHA-256** before
executing it, so nothing was retyped or altered. 33/33 applied; `profiles`,
`auth.users` (5 accounts) and `categories` were all intact afterwards.

**Two data notes, both harmless here.**
- Staging's `categories` had been seeded by hand with `sports-hobbies`, while
  the migrations define `sports-equipment`; migration `20261202090000` inserts
  by slug, so both existed afterwards. `sports-hobbies` is unused by the app
  (the code maps `sports-equipment`) and was **deactivated, not deleted**.
- One later upload to an approved listing flipped it back to `pending`. That is
  the intended re-review rule, not a defect.

**A real defect found and fixed.** `POST /functions/v1/listing-photo-urls`
answered **500 "permission denied for table listings"** on staging. No
migration had ever granted the service role SELECT on the listings schema —
they grant `anon`/`authenticated` only — so the Edge Function could not read the
listing it was supposed to check. The local harness hid this because
`tools/local-supabase/src/bootstrap.ts` ran
`grant all on all tables in schema public to service_role` after the migrations.
The fix is migration **`20261204120000_grant_service_role_reads.sql`**:
per-column SELECT on exactly what the function reads. Making the harness
faithful then exposed a second, subtler half: PostgREST needs SELECT on a
column a request *filters* with, so `user_roles.user_id` had to be granted
alongside `role`. Both are in the migration and covered by
`supabase/tests/service_role_grants.test.sql` (10 assertions; 3 fail without the
migration).

**Verified on staging with real accounts** (three confirmed
`student.cinec.edu` students with registration numbers, one admin, guests):

| area | result |
| --- | --- |
| Eligibility gate | Pass — confirmed student without a registration number is `eligible: false`; the number is stored upper-cased and trimmed |
| Listing creation + RLS | Pass — pending by default; hidden from guests and from other buyers; visible to the owner |
| Admin approval / rejection | Pass — non-admin refused `42501`; both decisions write a `listing_moderation_log` row |
| Guest visibility | Pass — public API returns exactly the approved listings, never the rejected one |
| Photo upload + path rules | Pass — `sellerId/listingId/fileName` accepted; another seller's folder refused `42501`; a row whose path belongs to a different listing refused `23514` |
| Photo pipeline | Pass — guest receives a signed URL, TTL 300, and it serves the PNG |
| Rent | Pass — accepted with price 2×500=1000, both handovers, buyer reports return, owner confirms receipt, completes; listing stays `approved`, dates free again |
| Sell / Exchange / Donate | Pass — all three complete and move the listing to terminal `transferred` |
| Terminal state | Pass — owner cannot reactivate, a second student cannot request it |
| Rental overlap | Pass — accepting the second overlapping request refused `22023`; pending overlaps are allowed by design |
| 24-hour window | Pass — requester may cancel inside the window; after backdating past 24h the cancel is refused |
| Buyer-first return | Pass — owner's confirm-receipt is refused before the buyer reports |
| Request privacy | Pass — an outsider's cancel/contact calls are refused `42501`; guests cannot read `requests` |
| Ratings | Pass — buyer rates the completed sale |

Then, on the final branch state: **852 SQL / 216 frontend / 154 smoke, 0
failures.**

**Still blocked** are only the browser-side items: the preview build (needs the
two Cloudflare variables — unchanged, see §3) and the five LFS images (§4).
Supabase auth was also corrected: `site_url` and the allow list pointed at
`http://localhost:8443`, so confirmation and reset links would have gone to
localhost; they now target the preview URL, with the local dev origins kept.
