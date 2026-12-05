# PR #17 / #19 consolidation audit

## Resolution — supersedes the initial findings below

- Missing `demo_accounts` and `public_marketplace` migrations reconstructed from read-only staging schema inspection. They contain schema/functions/permissions only, no account creation, role assignment, demo enrollment or credentials. Operator/admin maintenance functions are defined but never called by the migration.
- Six local migration filenames now match staging-generated version identifiers. Earlier mappings below are historical. No live migration replay or history repair was performed.
- Current SQL suite: **807 passed, 0 failed, 31 files** on a fresh local database with the full migration chain.
- Historical rental fixtures use explicit SECURITY INVOKER test helpers supplying v2 consent/details; actual production RPCs and guards remain unchanged. The new `rental_v2_consent.test.sql` directly tests old RPC bypass refusal, stale/false consent, server evidence, owner permissions and contact privacy without those helpers.
- Obsolete student-domain/mandatory-registration expectations were replaced with confirmed-email/closed-campus-registration tests. Unconfirmed-account storage and listing negative tests remain. The test count is not directly comparable to the old student-only suite; this is a policy update, not skipped failures.
- Frontend: **269 passing tests / 19 files**; frontend/tooling typecheck and production build pass.
- Real staging authenticated RPC rollback probe passed using freshly generated temporary personal-email identities: old submit refusal, false customer/owner consent refusal, pending contact denial, acceptance, contact availability and frozen six-clause v2 evidence. Every fixture rolled back. Existing accounts/listings/requests unchanged by this work.
- GitHub review restriction was removed by the owner; PR reported CLEAN, no review required. No protection settings were changed by the agent.
- Browser/mobile acceptance remains unverified. The imported older smoke/concurrency harnesses have not been ported/run against current consent rules; no success is claimed for them. Supported current automated verification is `npm test`, `npm run typecheck`, `npm run build` in frontend and `npm run test:sql` plus `npx tsc --noEmit` in tools/local-supabase.

### Database operations note

Schema-only reconstruction deliberately does not recreate historical demo-account data. This is not a byte-for-byte reproduction of data-provisioning statements. The local file versions match staging, but operators must still review a database deployment diff rather than run a blind db push. No production database migration is part of this merge.

## Initial audit (historical)

## Sources and boundaries

- Imported source: PR #17 head `241ea1569dedb8c31e52528fd54ba6de795c3b23`.
- Destination: current branch `arena/f88eb94a-vikka` / PR #19.
- PR #16 head is an ancestor of PR #17 (verified with git merge-base --is-ancestor).
- PR #17 and #19 overlap in 40 changed files. A blanket merge was deliberately avoided.
- No branch switch, production change, live migration execution, user-data mutation, PR closure or main merge performed.

## Restored selectively

- 24 missing historical schema migrations from PR #17, including request authorization, completed-item protection, storage authorization, request lifecycle, issues, ratings, notifications and wishlist.
- Missing SQL regression tests and the local PGlite SQL runner/tooling.
- Missing listing-photo-urls Edge Function entry point and its guest-callable config. The existing shared authorization/signing handler is retained unchanged. This is source restoration, not an Edge Function deployment.
- Wishlist service and its four unit tests. This does NOT implement the Wishlist UI.

Existing auth code, current App routing, current frontend services, acceptance-only contact privacy, rental-v2 consent, default guarantees and recent UI changes are retained. No existing migration was rewritten.

## Validation

- Frontend: **269 passing tests / 19 files**.
- Frontend typecheck and production build: passed.
- Local test-tool typecheck: passed.
- Local database bootstrap: all repository migrations apply successfully on a fresh PGlite database.
- Full imported SQL suite against the current migration chain: **629 passed, 30 failed, 30 files; 8 files with failures**. Exit status is nonzero. Some files abort after prerequisite failures, so this is not the total number of original assertions.
- Failing files: cancel_authorization, cancellation_window, completed_item_availability, contact_details, day1_requests, notifications, request_lifecycle, return_order.

The failures expose historical fixtures calling the old rental submission/acceptance RPCs without mandatory guarantee/consent. Old pending-contact expectations also conflict with the current acceptance-only privacy rule. Original assertions were retained, not skipped or weakened. A trial test-only adapter was discarded; it is not part of this patch.

## Read-only staging schema audit

Project: `fywxlfuusftsqbosxdzq` only.

Staging migration history confirms the restored 24 historical migrations are already applied. DO NOT replay them on staging. The current submit/respond overloads, guarantee/consent guards and wishlist RPCs are present.

Two additional applied migrations are still absent from repository history:

- `20261204203104_demo_accounts`
- `20261204215107_public_marketplace`

The latter changes marketplace write eligibility to confirmed-email accounts, closes campus registration-number submission and depends on demo-account helper functions. Its definition was inspected read-only. These changes must be reconciled before the fresh database can be claimed equivalent to staging. Do not blindly import demo-account data or credentials. Extract/review schema-only changes separately from any data provisioning.

The six later agreement/contact/guarantee migrations have staging-generated versions different from local filenames:

| Local | Staging | Name |
| --- | --- | --- |
| 20261205001000 | 20261205004404 | request_contact_after_acceptance |
| 20261205002000 | 20261205005852 | request_guarantees_and_listing_notifications |
| 20261205003000 | 20261205012309 | rental_agreement_consent |
| 20261205004000 | 20261205012408 | bind_rental_consent_to_displayed_details |
| 20261205005000 | 20261205015553 | default_guarantees_agreement_v2 |
| 20261205006000 | 20261205015648 | enforce_effective_default_guarantees |

Name correspondence is not proof of byte-for-byte SQL equivalence. Do not run supabase db push or migration-history repair until a reviewed reconciliation plan is prepared. No such repair was executed.

## Remaining work / merge gates

1. Safely recover missing schema-only eligibility changes; exclude live account provisioning. Verify fresh schema matches staging rules.
2. Port historical rental fixtures explicitly to v2 RPC arguments while preserving negative permission assertions. Add direct tests proving old RPCs cannot bypass consent. Update pending-contact assertions to expect denial.
3. Re-run complete SQL/security suite, frontend tests and local smoke/concurrency checks. Imported smoke/concurrency fixtures have NOT been validated against current consent rules.
4. Complete staging browser/mobile acceptance (still unverified).
5. Obtain required GitHub review. GitHub currently reports REVIEW_REQUIRED / BLOCKED. Do not use admin bypass or weaken branch protection.
6. Only then merge the reviewed PR; close superseded PRs only after checking that all needed work is preserved.

The user authorized eventual main merge, but authorization does not resolve these technical/review blockers. No merge has been attempted while the SQL suite is red.
