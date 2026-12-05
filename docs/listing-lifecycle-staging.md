# Listing lifecycle — staging implementation and evidence

Follow-up: request/booking actions are now implemented separately; see `request-lifecycle-staging.md`. The notes below record the listing slice at its original sign-off, not a claim that its pending browser checks have since passed.

## Scope and status

Create listing → private photos → submit → owner status → admin approve/reject → public approved browse/detail.
Implementation and automated/database verification are complete for this slice. **Real-browser upload, signed-photo rendering and the complete two-account walkthrough remain NOT VERIFIED in this session.** Do not describe this report as full browser sign-off.

- Branch: `arena/f88eb94a-vikka`; staging: https://arena-f88eb94a-vikka.vikka.pages.dev
- Academic demo, not a public production launch. No paid domain or SMTP change.
- No PR merge, production change, account/role change, or persistent test listing created by this work.
- Reused reviewed, narrowly selected services/components from PR #17 head `241ea1569dedb8c31e52528fd54ba6de795c3b23`; PR itself remains unmerged. No auth implementation was imported/replaced.

## Actual changes

- Public home cards, browse/search/type/category/sort/pagination and UUID detail pages use staging data, not the static sample array. Unavailable/private records never fall back to a camera sample. Detail URLs now carry the UUID and fresh-tab routes are parsed.
- Create form validates details/prices/policy acknowledgement; saves a draft, uploads JPEG/PNG files (max 3, 8 MB each), then submits. No success before the API confirms. Saved draft ID is retained across retries; successful uploads aren't repeated after a submission error.
- Photo picker supports preview/removal before saving. Storage is private (`listing-review`); short-lived links come from `listing-photo-urls`, not public storage URLs. Photo failures are reported separately from empty photos.
- My Listings reads the authenticated owner's records and actual statuses/rejection reason. Drafts can be submitted; draft/rejected details can be corrected and resubmitted (existing saved photos kept unchanged).
- Admin screen now opens the real pending queue, with actual item/photos/details and approve/reject RPCs. Rejection requires a reason; self-moderation is denied. Removed the disconnected demo approval screen and fake admin summary cards from this path.
- No promise of review emails: owners check My Listings for results.
- Request/booking actions on real detail pages are explicitly not connected in this slice. Other dashboard request/overview panels remain pre-existing prototypes; this is not a claim that the entire marketplace is finished.

## Backend audit (read-only; no migrations applied)

Existing staging schema already includes `browse_listings`, moderation RPCs, moderation audit log, listing owner guards and verified-email access checks. The source branch's migration subset does not fully reproduce this hosted schema: do not blindly run db push or assume a fresh database is provisioned by this PR.

`listing-photo-urls` is ACTIVE (version 1). The private bucket permits JPEG/PNG and limits size to 8 MB. Included shared photo-handler source is for contract tests; no Edge Function was deployed in this task.

## Database checks executed with real anon/authenticated roles

All temporary inserts used new random listing UUIDs inside transactions ending in ROLLBACK. Existing account IDs were used as JWT actors, without modifying accounts.

PASS:
- Buyer creates draft and submits pending.
- Buyer cannot approve via RPC or direct status update.
- Anonymous user cannot see pending or rejected listing.
- Admin approves another owner's pending listing; audit row is written.
- Anonymous approved-only browse returns the approved fixture.
- Blank rejection reason is refused; valid rejection is audited.
- Owner can see rejected status and reason.
- Admin cannot approve or reject their own listing.
- Another buyer cannot read someone else's pending listing.

Existing listings before/after: **8**, identical fingerprint `ff575982d3722181dca683fd4afb43fe` (MD5 of ordered row_to_json text). No fixture survives rollback.

## Automated verification

Verified: **161 tests passed across 9 files**, TypeScript check passed, and production build passed.

Run `npm test`, `npm run typecheck`, and `npm run build` from frontend.
Tests cover auth regression, file limits/signatures, upload paths and failures, photo signing contracts, admin failure/success behavior, form retry/no-false-success, owner rejection feedback, approved-only detail reads, and browse RPC filters.
No dependencies changed; both existing lockfiles remain untouched. Existing Vite chunk/config-loader warnings are non-fatal.

## Required real-browser acceptance at the staging URL

Use two accounts: a verified ordinary user as owner and an existing admin as reviewer. Do not use the same admin account for both roles (self-review is intentionally blocked).

1. Owner: Post an item, fill valid details, choose real JPG/PNG photos, submit. Confirm My Listings says Pending review after reload.
2. Guest/private window: pending listing must not appear in browse, nor load through its direct UUID detail URL.
3. Admin: open Admin dashboard → listing approval. Verify actual text/photos; approve.
4. Guest: refresh browse, search the title, open detail. Verify actual price/description/photos; copy URL into a new tab.
5. Separate test listing: admin rejects with a reason. Owner refreshes My Listings and sees that exact reason; guest cannot find it. Owner can correct details and resubmit.
6. Try invalid/oversize images and a disconnected network; no false success. Check layouts at phone and desktop widths.

Real network upload/Edge Function CORS/signed-photo display and responsive layout are still pending human-browser evidence. Automated mocks and SQL tests do not replace those checks.
