# Requests and bookings — staging implementation

Follow-up: guarantees, notifications, ratings and report/issue UI were subsequently connected. See `guarantees-community-staging.md`. This historical report does not imply the pending browser walkthrough has passed.

## Status

Implemented and locally tested; real-browser two-account acceptance remains pending. This is not a claim of a fully verified public launch. Listing photo/browser acceptance from the previous task is also still pending.

Scope: real listing → request (rent/sell/exchange/donate) → owner accept/decline → both participants see state → cancellation, two-sided handover, rental return/completion. No online payments, real-time chat, or automatic transaction-email delivery added.

## Implementation

- Real listing detail exposes a request action to signed-in, email-confirmed users, but not the owner. Guests receive a login action. The server independently checks identity/eligibility/ownership.
- Rental calendar disables past and booked dates, validates 1–14 days, and displays the calculated total. Server derives listing owner/type and revalidates current terms, dates and availability.
- Requests Sent / Received and activity tabs now use live `list_my_requests` results, with manual refresh and 30-second refresh. No mock success statuses.
- Owner-only accept/decline, requester withdrawal while pending, accepted cancellation within the existing 24-hour window before any handover confirmation.
- Each participant confirms physical handover separately. Rental customer reports return first, then owner confirms receipt. Sales/exchanges/donations complete on two-sided handover; rentals complete on two-sided return.
- Contact details are fetched on demand only for accepted/handed-over/completed requests; phone numbers are not represented as verified.
- Dashboard overview counters now use the actual owner's listings and participant requests instead of static demo totals.
- Network/API failures remain errors; successful mutations reload authoritative state. Request modal cannot be dismissed during submission.
- Existing issue-resolution, rating, wishlist and notification UI are NOT completed by this slice. In particular, the old Notifications page remains prototype UI. An existing open transaction issue can correctly block return confirmation via the backend; the error is shown, not bypassed.

## Privacy correction

Audit found the hosted `request_contact_details` function exposed participant email/phone even while pending, contradicting the app's acceptance-only promise. Applied the staging-only migration named `request_contact_after_acceptance`; source is `supabase/migrations/20261205004404_request_contact_after_acceptance.sql`.

It requires a participant identity AND accepted/handed-over/completed status before returning contacts, with fixed empty search_path and authenticated-only execute permission. No existing rows were modified. Production was not changed.

The connector returned a null migration version; its applied name is known. The local migration subset still does not reproduce every earlier hosted migration: don't blindly push this branch to a fresh database or assume migration-history parity.

## Evidence

- Automated suite: **214 passing tests in 12 files**; TypeScript and production build pass.
- Reused selected request service/calendar/dialog code and tests from PR #17 head `241ea1569dedb8c31e52528fd54ba6de795c3b23`, with revised contact copy and new live dashboard wiring. PR #17 was NOT merged.
- Real DB role tests used temporary listings/requests inside BEGIN / ROLLBACK:
  - request submission appears in sender's list;
  - pending contact retrieval refused;
  - requester cannot accept their own outgoing request;
  - owner accepts, recipient list updates, 3-day rental at Rs.100/day freezes total Rs.300;
  - participant contact retrieval works after acceptance;
  - second overlapping pending rental cannot be accepted;
  - first handover confirmation prevents cancellation;
  - two-sided handover and ordered rental return reach completed;
  - unrelated user (including non-participant admin) cannot list/read contacts for the fixture;
  - pending withdrawal, owner decline, accepted cancellation within window;
  - cancelled/rejected contacts refused;
  - sale completes on both handover confirmations, then rejects new requests for the transferred item.
- Database exclusion constraint `requests_no_overlapping_rentals` verified: inclusive date ranges for accepted/handed-over rentals. Acceptance also takes a per-listing advisory transaction lock. Sequential overlap test passed; a simultaneous multi-client race test was not run.
- Existing records before/after remain identical:
  - listings: 8, MD5 `ff575982d3722181dca683fd4afb43fe`
  - requests: 7, MD5 `bf550fed422ce47bd877fcb1bad9381f`
- No account or role changes. All request/listing fixtures and transaction notifications rolled back. No production changes, dependencies changed, or PR merges.

## Human browser acceptance still required

Use an owner and a different verified requester at https://arena-f88eb94a-vikka.vikka.pages.dev.

1. Open an approved rental as requester, choose future dates and submit. Confirm real pending status after refresh.
2. Owner opens Requests Received, accepts. Check both accounts and the agreed total; contacts must be unavailable before acceptance and available afterwards.
3. Attempt an overlapping request/acceptance. Expect refusal, never a fake success.
4. On a separate request, test decline and pending/accepted cancellation.
5. Only for a demo item handover, confirm both sides; then requester reports return and owner confirms receipt. Verify Completed in both views.
6. Check phone layout, calendar keyboard controls, refresh/back navigation, API errors and cross-account privacy.

Do not confirm physical delivery for a real transaction that has not actually happened. Date limits, expired cancellation windows and storage/browser/network behavior are not proven by screenshots or component mocks alone.
