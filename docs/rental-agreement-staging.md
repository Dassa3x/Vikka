# Versioned English rental agreement — staging

## What changed

A styled Rental agreement panel now shows the item, pickup/return dates, selected guarantee and total, followed by five English clauses and an unchecked, mandatory customer checkbox. The owner reviews the saved agreement and must separately tick their own checkbox before accepting a pending rental.

New rental listings default to explicit temporary-custody CINEC ID/NIC options **where legally/institutionally permitted**. Custom and visual-only options remain possible. No existing listing is rewritten, and visual-only options are not reinterpreted as custody agreements.

Terms cover timely return, conditional document custody, owner safekeeping, no copying/photos/uploads/sharing, document return on item return, no continued retention for a fee/damage dispute, and the limits of platform responsibility. The UI says not to use custody if prohibited by law or issuer rules. These are product terms for review, not a legal opinion or verification of Sri Lankan/CINEC permission. No identity document numbers/images are collected by this feature.

## Consent evidence and validation

- Version `rental-v1`; server-generated clause text, item/dates/price/guarantee snapshot, customer timestamp and owner timestamp.
- Customer checkbox resets after date, guarantee, listing/title or price changes. It is never pre-selected. Send request stays disabled until accepted.
- Backend rejects missing/current-version consent, old rental submission RPC bypass attempts, and stale displayed item/date/price/guarantee data. The browser sends the exact displayed summary; the server compares it under a listing-row share lock before saving.
- Owner acceptance is atomic with the existing response function, preserving existing date-overlap, listing-terms and eligibility checks. Failed acceptance rolls back owner consent too.
- Both timestamps and saved clauses are returned through the existing participant-only request snapshots/agreed terms. Customer evidence is immutable. Later status changes do not rewrite the agreement.
- Non-rental requests do not require this rental agreement.
- Existing consent is NOT invented/backfilled. Old accepted transactions may continue normal handover/return. **Legacy pending rentals must be cancelled by their requester and re-submitted with consent before acceptance**; the owner UI explains this. No old request was cancelled automatically.

## Visual preview

`/agreement-preview.html` is a backend-free design preview with an example camera/dates. It renders the same React agreement component to static markup; checking the preview box merely enables a preview button. It never submits requests or stores consent. This is not proof of end-to-end testing.

Regenerate after changing the component/terms/styles:

```
node frontend/scripts/build-agreement-preview.cjs
```

The actual live flow remains listing detail → Request rental → choose dates/guarantee → review agreement → submit.

## Staging migrations applied

- `rental_agreement_consent`: nullable agreement version/customer/owner timestamps, guard trigger, consent-aware submit/respond overloads.
- `bind_rental_consent_to_displayed_details`: eight-argument submit RPC, comparison of displayed summary, revocation of authenticated execution on the intermediate seven-argument helper.

Source files: `20261205012309_rental_agreement_consent.sql` and `20261205012408_bind_rental_consent_details.sql`. Connector reported version=null for both names. Production untouched; older local/hosted migration drift remains—do not blindly push the complete local migration folder to another database.

## Verification

- 247 automated tests pass across 17 files; TypeScript and production build pass. Tests include unchecked/disabled initial state, re-consent after date/guarantee changes, and required owner consent. Existing Vite advisories remain non-fatal.
- Real staging role probes, all temporary fixtures inside ROLLBACK: old RPC bypass refused; false customer consent refused; stale displayed details refused; current agreement and timestamp persisted; owner old RPC/false checkbox refused; owner true acceptance stores both timestamps and five clauses; handover and return still succeed.
- Existing listings: 8, unchanged ordered row_to_json MD5 `ff575982d3722181dca683fd4afb43fe`.
- Existing requests: 8, unchanged normalized JSONB excluding new nullable fields MD5 `7203b63b138ddee49aedf252a7cdbc80`; recorded consents after rollback: 0. No pre-existing account/role/listing/request was edited.
- Real-browser desktop/mobile and two-account acceptance remain pending. The static design preview does not replace these tests. Legal/institutional suitability has not been verified.

No dependencies changed, PR merges, or production writes.

## Compact request UI follow-up

The request dialog now shows only mandatory unchecked consent and a link to the full English Rental Agreement. Existing date/price/guarantee fields remain in place; no duplicate large agreement panel. The footer links to Rental Agreement directly below Privacy under Legal. Terms open in a separate tab so the request draft stays intact. The full recorded agreement remains visible in request records. Backend consent enforcement and version are unchanged.

`npm run build` generates `/rental-agreement.html` from the same clause constants as the consent snapshot, along with the updated backend-free `/agreement-preview.html`.

## Owner-selectable guarantee options follow-up

The earlier “Fixed defaults and rental-v2” section records the initial fixed-default implementation and is superseded for current guarantee choices by migrations `20261205062545_owner_selectable_guarantee_options` and `20261205062713_preserve_transferred_listing_guard` (the latter retains the terminal transferred-listing rule while adding the explicit-choice review check).

- New rental forms preselect the CINEC ID and NIC suggestions as checkboxes. Owners can tick or untick either one, add up to five custom choices, or offer no guarantee.
- The database stores the exact list the owner saved. Renters can select one of the displayed choices; a removed option is rejected server-side, and a rental with no offered option can proceed without a selection.
- Radio/checkbox inputs now reset inherited form padding so the controls and their labels are clickable.
- A compatibility flag keeps the previous defaults visible and enforced for pre-existing listings until their owner saves an explicit list. This does not rewrite their listing rows. The current pending staging listing remained unchanged by the migration.
- Applied only to `vikka-staging`; `vikka-production` was not touched.

## Fixed defaults and rental-v2

All rental requests now offer fixed conditional NIC/CINEC custody defaults plus owner alternatives (up to five custom options). Defaults are computed in the UI and database request guard, not backfilled into listing rows. Existing custom and visual-only options retain their meaning. Editors display read-only defaults and save custom options separately. No existing consent or listing records were rewritten.

New requests require rental-v2, adding platform-connection role, owner custody responsibility and a legally limited liability disclaimer. Existing v1 consent snapshots remain unchanged and can still be accepted against their recorded terms. No-consent historical pending rentals still require resubmission. Legal/issuer permission has not been verified.

Staging migrations: default_guarantees_agreement_v2 and enforce_effective_default_guarantees. A formatting-sensitive first replacement did not update the hosted guarantee guard; an explicit replacement corrected it. Rollback trigger probes then passed both default choices, missing/invalid guarantee refusal, v1 new-request refusal and v2 six-clause server evidence. These were isolated temporary-table trigger probes, not authenticated end-to-end RPC/browser tests.
