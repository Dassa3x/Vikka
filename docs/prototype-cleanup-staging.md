# Task 2 — prototype actions/pages cleanup

## Changes

- Removed unused sample listing cards and local-only wishlist toggles. Live listings and the new database-backed Wishlist remain unchanged.
- Removed old static Overview and Notifications components, including canned activity counts and the fake “all notifications marked as read / email notification sent” messages. Live dashboard/notification components remain active.
- Removed the old RequestSection prototype, including locally simulated request acceptance/cancellation/completion. Unknown dashboard sections now display an unavailable message and an actionable return to Overview instead of sample transactions.
- Removed unused local-only Rating component and unused rental/sale modal state. Real aftercare/rating/report components are retained.
- Removed the generic prototype-action toast fallback. Shared non-submit buttons without handlers are disabled instead of implying an action succeeded.
- Fixed the Home search: the typed, trimmed query is forwarded to LiveBrowse. A fresh navigation clears stale search/category filters rather than carrying unrelated filters into the next browse action.
- Fixed Home “Post an item”: signed-in users go to the real post form; guests go to login, matching protected routes.
- Header category names now match seeded active catalogue names. Replaced the obsolete inactive Furniture entry with active Hostel Essentials and added Clothing & Accessories. No database categories were changed.
- Removed invented member profile ratings/history. Unknown information pages clearly say unavailable; About has actual demo-scope copy.
- Help centre now gives actual listing/request/return/wishlist/report/recovery steps. Footer labels the site as an Academic demo, not a prototype or production-ready service.
- Hero imagery remains illustrative; alt text no longer implies those pictures are active listings.

## Retained and intentional

Auth/recovery, real listings and moderation, requests, handover/returns, Wishlist, notifications, ratings/reports, profile-name saving and admin pages retain their live backend implementations. No working feature was hidden.

Campus verification remains visibly unavailable. Payments, chat, SMS/push and automatic marketplace emails were not added. Contact remains an informational guide to existing report/issue flows, not a working support inbox/form. Terms/Privacy pages are guidance, not a claim of legal review. Actual legal/institutional permission for ID custody is still unverified.

## Verification

- 283 frontend tests / 21 files passed (6 new cleanup/navigation tests).
- Typecheck and production build passed; existing Vite advisory warnings remain.
- Source audit found no remaining prototype-action fallback or locally simulated request/review success components in App.tsx.
- Existing successful listing completion state in LiveListings is retained because it follows a backend save, not a fake timer/local status action.
- No database migrations, existing data changes, production deployment or main/PR merge in this task.

These are source/component tests, not real browser E2E proof. Full mobile/browser acceptance and tasks 3–5 remain separate work. Old imported local smoke/concurrency harness limitations from the consolidation audit remain unchanged.
