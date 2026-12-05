# Task 4 — error handling and validation

> Current cross-feature status and final walkthrough: [Demo readiness report](demo-readiness-report.md) and [acceptance checklist](demo-acceptance-checklist.md). Counts below describe the original task snapshot.

## Completed changes

- Added `safeServiceCall`, a last-resort UI boundary for unexpected throws/rejected promises and missing result envelopes. Expected structured service/permission errors are preserved; raw thrown exception details are not rendered. Valid null data remains supported for operations that intentionally return no data.
- Applied the boundary to request submission/bookings, listing flows, community reads/actions, ratings/reports, notifications, reviews and moderation queues. Existing service-layer validation and backend authority remain intact.
- Added synchronous ref locks to requests, ratings/reports, transaction issues, notification actions, own-listing review submissions, moderation decisions and profile-name updates. Notification/report/issue moderation locks stay held through their refresh.
- Added request message, report reason/details, rating score/comment, transaction issue and profile-name validation at UI entry points, in addition to existing service/backend checks.
- Added generation guards to notification/review/moderation loads so obsolete responses cannot overwrite a newer filter/load or update an unmounted list.
- Unexpected listing upload failures retain the saved draft ID for retry. An ambiguous initial create failure disables further creation in that form and directs the user to My Listings, rather than blindly creating another draft.
- Request/report/rating services reject incomplete mutation results instead of turning missing IDs or invalid statuses/scores into success objects.
- Failed own-listing loads no longer also claim that the user has no listings.

## Verification

- **302 frontend tests / 24 files passed** (16 additional cases since Task 3).
- **812 SQL assertions passed / 0 failed / 31 files**; no SQL/schema changes in this task.
- Frontend typecheck, production build and git diff --check passed.
- New regression cases: rejected request/report/rating/moderation promises, loading recovery, draft retry after upload failure, ambiguous initial draft save, same-tick duplicate requests and notifications, malformed mutation data, sanitized exceptions and preservation of permission errors.

## Boundaries

This is automated/component/service verification, not browser/network fault-injection E2E. No claim is made that a client-side lock guarantees exactly-once execution across devices or after an unknown network outcome. Backend uniqueness/authorization remain authoritative; ambiguous outcomes instruct users to refresh/check state.

Auth and existing Wishlist protections remain in place and their regression suites pass. Existing live request action error/locking behavior was retained. No permissions were loosened, no automatic retries or live records altered, and no migration applied.

Task 4 is deployed to the working branch's staging preview only. No main/PR merge or production deployment. Task 5 final demo audit/documentation and actual browser/device acceptance remain separate work.
