# Marketplace acceptance status

> Current cross-feature status and final walkthrough: [Demo readiness report](demo-readiness-report.md) and [acceptance checklist](demo-acceptance-checklist.md). Counts below describe the original task snapshot.

## Scope and result

Automated regression review of Rental, Sell, Exchange and Donate flows completed on the current working branch. This is NOT a claim of completed real-browser end-to-end acceptance or public-launch readiness.

- 265 tests passed across 18 files.
- TypeScript typecheck passed.
- Production build passed (existing Vite native-loader and bundle-size advisories remain).
- git diff --check passed.
- Added 17 regression cases; no application behavior changes were needed by these cases.
- No accounts, listings, requests or production data changed during this QA turn.

## Newly verified with component mocks

- Sell/Exchange/Donate submissions omit rental dates, guarantee and agreement data, and do not fetch rental bookings.
- Historical rental listings with no stored guarantee options display both defaults, initially unselected, and refuse submission without a choice.
- Sell/Exchange/Donate owner acceptance does not require rental consent.
- All four request types require the physical-handover confirmation prompt before calling the service; cancelling the prompt sends nothing.
- Owner cannot confirm rental receipt before customer reports return.
- Both rental participants have their appropriate return action.
- Completed Sell/Exchange/Donate records offer no rental-return or handover action.

These tests use jsdom and mocked service responses. The aftercare component is isolated in dashboard lifecycle tests; its own existing tests run separately. This does not prove live database behavior, real two-account sessions, physical exchanges or mobile rendering.

## Prior evidence, not rerun in this turn

See rental-agreement-staging.md, request-lifecycle-staging.md and guarantees-community-staging.md for prior staging SQL rollback evidence. Those documents distinguish authenticated RPC probes from isolated trigger probes. Do not equate this turn's tests with fresh staging database verification.

## Still required before calling browser acceptance complete

No Chromium/Chrome executable or cached Playwright browser is available in this workspace. Real staging browser testing remains unverified:

1. On staging, use two separate verified test accounts (owner and requester), plus the authorized admin for approval. Use clearly marked demo listings, never real unperformed handovers.
2. Create and approve a rental listing: confirm fixed ID defaults and custom alternatives.
3. Request as customer: check dates, price, required selection, agreement link and consent reset; refresh and confirm persisted state.
4. Owner accepts recorded terms. Verify contacts are hidden before acceptance and available only to participants afterwards.
5. Both participants confirm a demo handover; customer reports return, owner confirms receipt; check Completed and rating/report controls.
6. Repeat Sell/Exchange/Donate: no rental-only fields; completion after both handovers, not rental return.
7. Test decline, cancellation, overlap refusal, errors, refresh/back navigation and unrelated-account privacy.
8. Repeat key screens on a phone or real browser mobile viewport: calendar, modal scrolling, checkbox, footer links and actions.

Existing screenshots are user-provided evidence of individual screens, not proof of every step above. No PR merges or production deployment are authorized by this report.
