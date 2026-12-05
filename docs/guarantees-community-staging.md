# Guarantees, notifications, ratings and reports — staging

Policy/consent follow-up: see `rental-agreement-staging.md` for the subsequently requested conditional custody options and mandatory, versioned two-party consent. Earlier visual-only defaults below are historical, not the current defaults.

## Status and scope

Implementation, component/service tests and rollback-only database checks pass. **Real-browser acceptance (including phone layout) remains pending**, as do the previously outstanding listing-photo and two-account request walkthroughs. No claim of total project completion or public-launch readiness.

Work is on `arena/f88eb94a-vikka`; preview https://arena-f88eb94a-vikka.vikka.pages.dev. No PR merges or production writes. Selected existing notification/rating/report services and UI were reviewed and brought over from PR #17 head `241ea1569dedb8c31e52528fd54ba6de795c3b23`; the PR itself is still unmerged.

## Guarantee correction

- Rental create form starts with CINEC student ID and NIC **visual checks at handover**, permits custom options and removal (up to five, max 120 chars per option).
- Never upload/copy/photograph/retain an original ID. This is not ID verification by the platform.
- Rental request form shows the owner's actual offered options. When options exist, the renter must select one before submission.
- New nullable `requests.selected_guarantee`, immutable after submission, plus immutable `listing_snapshot.selected_guarantee`. Existing participant-only `list_my_requests` returns the snapshot to both accounts; dashboard shows the choice.
- A five-argument `submit_request` overload accepts the selection. A table trigger validates membership against current listing options and protects inserts through the old RPC too. Both RPC and direct-table insertion use the same rule.
- Existing records are not backfilled or rewritten. Old listings with no options show “owner has not required a guarantee”; old requests have no recorded selection. **To add guarantees to an existing published listing, its owner must use My Listings → Edit details & resubmit and get a fresh admin approval.** Approved listing editing was enabled in the owner UI; existing server review rules remain enforced.
- Empty-option rentals remain supported intentionally; non-rent requests cannot invent a guarantee choice.

## Notifications

- Live notification list, All/Unread filters, mark one/all read, manual refresh and a real unread badge (30-second refresh).
- Existing request lifecycle notifications remain database-generated.
- Added database-generated listing approved/rejected notifications; no backfill. Listing notifications open My Listings; request notifications open the participant's all-requests view.
- This is **in-app only**, not marketplace email/SMS/push delivery.

## Ratings and reviews

- Completed requests expose Leave a rating (1–5, optional comment max 500). One rating per participant/request, no frontend-provided target identity.
- Given/received reviews are live in Account → Reviews. Existing ratings are detected when opening a completed request; duplicates are also denied server-side.
- Public listing detail shows seller average/count only, not private rating identities.

## Reports / disputes

- Actual listing detail exposes Report this listing, login-aware and backed by `submit_listing_report`.
- Handed-over/completed requests expose transaction issue submission; user's own issues and admin resolution notes are visible with Refresh issue status.
- Admin navigation has Listing Approval, Listing Reports and Transaction Issues queues, with resolve/dismiss actions and optional notes.
- A report resolution is an administrative decision record: **it does not automatically delete/unpublish a listing, cancel a request or transfer money**. Existing issue rules prevent owner return confirmation while an open issue exists. Resolving an issue lets the normal transaction process continue; it does not fake completion.
- No marketplace emails are promised. No ID number/photo is required in reports.

## Staging migration

Applied through the authorized connector as `request_guarantees_and_listing_notifications` (connector returned version=null). Repo source: `supabase/migrations/20261205005852_request_guarantees_and_listing_notifications.sql`.

Changes: selected guarantee column, insert/update guard trigger, five-argument submission RPC with authenticated-only execution, expanded notification-kind check and listing-decision notification trigger. No existing accounts, roles, listings or request fields were modified. New column is nullable for historical rows.

The older hosted migration history still exceeds this branch's local subset. Do not blindly db push to a fresh database; this is an existing-staging deployment, not a clean-room provisioning test.

## Evidence

- **245 tests passed / 17 files**, TypeScript check pass, production build pass. Existing Vite config-loader/chunk-size advisories remain non-fatal. No dependency/lockfile changes.
- Real authenticated/owner/admin SQL flows, all new fixture rows inside a transaction ending in ROLLBACK:
  - new listing admin approval produces an owner notification;
  - owner can mark own notification read; another user cannot mark it;
  - missing selection through legacy RPC refused; invented option refused;
  - valid selection persists in requester and owner snapshots;
  - rating before completion refused; non-participant rating refused;
  - listing report submits; buyer cannot resolve it; admin can dismiss it;
  - participant reports a handed-over transaction issue; open issue blocks return completion;
  - admin resolves issue; owner completes the return; participant rating saves;
  - duplicate rating refused; given-rating list returns the saved score.
- Before/after fixture checks identical:
  - listings: 8, ordered row_to_json MD5 `ff575982d3722181dca683fd4afb43fe`
  - requests: 8, ordered JSONB minus new nullable column MD5 `7203b63b138ddee49aedf252a7cdbc80`
  - notifications 26; ratings 1; listing reports 0; transaction issues 0.
- The current baseline has 8 requests, not the prior task's 7; this task did not rewrite the existing records to match an older count.

## Browser acceptance checklist (not yet run here)

1. Owner creates a rental with CINEC/NIC plus a custom option, submits; different admin approves.
2. Different requester chooses dates: submit without a guarantee must refuse; choose custom option and send. Refresh Sent/Received; chosen guarantee must match on both sides.
3. Owner/requester checks Notifications, marks one/all read, checks badge and navigation.
4. Complete a demo rental through actual UI; leave rating, inspect given/received Reviews and public seller aggregate; duplicate must be refused.
5. Report a listing; admin opens Listing Reports and dismisses/resolves with a note.
6. Report a transaction issue; admin reviews under Transaction Issues; reporter refreshes issue status/notes. Verify return blocking and subsequent normal completion.
7. Verify desktop/phone layout, keyboard access, reload/back navigation and network-error displays.

Not included in this slice: wishlist implementation, real payments, ID uploads, chat, automatic enforcement against reported listings, or a claim that every remaining prototype page is production-ready.
