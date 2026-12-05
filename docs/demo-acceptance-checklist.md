# Vikka staging — demo walkthrough and acceptance worksheet

**All checkboxes below are pending manual acceptance.** Writing this worksheet does not mean the steps were executed. Run against https://arena-f88eb94a-vikka.vikka.pages.dev/ only.

## Prepare

- [ ] Record tested commit/deployment, date, tester, browser/version and device in the evidence table below.
- [ ] Use three authorized test sessions: owner, different requester and authorized admin. Never share passwords/tokens in chat or commit them.
- [ ] Use separate browser profiles/private windows to avoid mixing sessions.
- [ ] Use clearly named demo items/photos and future available dates. Do not alter unrelated users' listings or roles.
- [ ] Confirm internet, auth sessions and photo rendering on the actual demo device.
- [ ] For a simulated rental, provide a lawful non-ID guarantee alternative. Do not collect real ID documents/images or claim a real physical exchange occurred.

## A. Public navigation and auth

- [ ] Guest opens Home; page/assets render and scrolling works.
- [ ] Search for a known test listing; the typed query reaches Browse. Clear search and use a category/type link; old filters do not unexpectedly persist.
- [ ] Guest can find Log in on phone. Post/request/wishlist actions require login rather than pretending success.
- [ ] Log in with an authorized confirmed account; account name and dashboard navigation match that identity.
- [ ] If email verification/recovery is in demo scope, test an actual authorized mailbox: link delivery, expiry guidance, recovery session and new-password login. Otherwise explicitly exclude live email delivery from the presentation.
- [ ] Logout removes protected dashboard access; Back/refresh does not expose another user's activity.

## B. Listing and approval

- [ ] Owner posts a clearly marked demo listing; invalid title/price/category/photo input shows guidance.
- [ ] Rental form includes read-only conditional NIC/CINEC defaults and accepts a custom alternative.
- [ ] Save draft; refresh My Listings and verify persistence without duplicate drafts.
- [ ] Submit for review; listing is not public while pending.
- [ ] Separate authorized admin opens approval queue and sees photos/details.
- [ ] Approve the demo listing; owner sees current status and in-app notification; guest Browse can open it.
- [ ] For a separate demo draft, decline with a reason and verify the owner can see it. Do not approve an admin's own listing.

## C. Rental happy path (two distinct accounts)

1. [ ] Requester opens the approved rental. Select future pickup/return dates; confirm total = daily price × days between dates.
2. [ ] Both default guarantees and owner alternatives appear. No guarantee is preselected.
3. [ ] Submission without guarantee/consent is refused. Open the full agreement link; request data stays intact in the original tab.
4. [ ] Choose the demo alternative and tick consent. Change date/guarantee; consent resets. Review and re-accept.
5. [ ] Send once; confirm pending status in Requests Sent after refresh. Owner sees it in Requests Received.
6. [ ] Contacts are hidden while pending. Owner cannot accept a rental without their agreement checkbox.
7. [ ] Owner accepts; both accounts see saved dates/price/guarantee/terms. Contacts are available to participants only.
8. [ ] On the clearly simulated transaction, confirm handover from both sides. One confirmation is not represented as both-party completion.
9. [ ] Requester reports return. Owner confirms receipt only after that step. Both see Completed after refresh.
10. [ ] Completed participant can leave one rating. Duplicate rating is refused rather than shown as another success.

## D. Negative lifecycle checks (use separate demo transactions)

- [ ] Owner cannot request their own listing; unrelated account cannot accept/read contacts.
- [ ] Overlapping rental acceptance is refused and does not show success. This manual sequential check is not a simultaneous race test.
- [ ] Customer can withdraw pending request. Owner can decline with a note.
- [ ] Accepted cancellation follows the displayed time/handover rule. No cancellation is offered after physical handover is recorded.
- [ ] Cancelled/rejected requests do not reveal contacts.
- [ ] Transaction issue submission reports only after backend confirmation. Admin can review/resolve it; an unresolved issue is not silently bypassed.

## E. Sell / Exchange / Donate

Repeat with one clearly marked demo listing of each type:

| Type | Request has no rental dates/ID consent | Owner acceptance/contact privacy | Both handovers reach completion | No rental-return action |
| --- | --- | --- | --- | --- |
| Sell | Pending | Pending | Pending | Pending |
| Exchange | Pending | Pending | Pending | Pending |
| Donate | Pending | Pending | Pending | Pending |

- [ ] Donation is displayed as free. Exchange description explains what the owner seeks.
- [ ] Do not present any in-app payment processing; payment/collection are arranged outside the platform.

## F. Wishlist and account isolation

- [ ] From a listing detail, Save to wishlist; dashboard Wishlist shows it.
- [ ] Refresh, logout and login as the same user; the saved row returns from the server.
- [ ] Login as another account/admin; the first user's wishlist is not exposed.
- [ ] Remove the item; refresh and confirm it remains removed.
- [ ] A deactivated saved test listing is shown as unavailable and can still be removed, without a working public-detail link.

## G. Errors and repeat actions

- [ ] With a safe disposable draft/request, simulate offline/connection failure. The app shows an error, not false success or a permanently busy button.
- [ ] Rapidly press a submit button; verify only one operation/result rather than duplicated records.
- [ ] If an initial draft save outcome is unknown, follow the My Listings warning; do not create another draft blindly.
- [ ] Refresh/retry reloads current server state. Switching filters during loading does not restore old results.
- [ ] Failed moderation/rating/report actions retain context and do not claim completion.

## H. Mobile/browser matrix

Each cell starts **Pending**, not Passed. Test portrait/landscape, 200% zoom and software keyboard open where applicable.

| Device/viewport | Navigation & login/admin | Forms & photo picker | Calendar/modal/keyboard | Long text/actions & sideways overflow | Footer/agreements |
| --- | --- | --- | --- | --- | --- |
| 320px narrow phone viewport | Pending | Pending | Pending | Pending | Pending |
| 360px Android Chrome | Pending | Pending | Pending | Pending | Pending |
| 390px iPhone Safari | Pending | Pending | Pending | Pending | Pending |
| 430px phone | Pending | Pending | Pending | Pending | Pending |
| 768px tablet | Pending | Pending | Pending | Pending | Pending |
| 1024px tablet/laptop | Pending | Pending | Pending | Pending | Pending |
| 1440px desktop | Pending | Pending | Pending | Pending | Pending |

Check modal internal scrolling and reachable submit/close controls, focus containment/restoration, guest login, admin navigation, account names, multi-line guarantees and image loading. A CSS media query or jsdom test is not visual proof.

## Evidence record

| Check ID | Commit/deployment | Browser/device | Expected | Actual | Pass/Fail/Blocked | Screenshot/log reference |
| --- | --- | --- | --- | --- | --- | --- |
| Not yet run | — | — | — | — | Pending | — |

## Sign-off

- [ ] Critical A–G flows passed or a clearly documented demo-scope exclusion was agreed.
- [ ] Actual demo phone/desktop checks passed; remaining device coverage is stated honestly.
- [ ] No real ID data, secrets or unrelated users' information in screenshots/demo records.
- [ ] Any cleanup is limited to authorized demo fixtures; no unrelated records/roles changed.
- [ ] Reviewer explicitly approves the rehearsal result.
- [ ] A separate merge decision is made afterward. This checklist grants no automatic main merge, production rollout or hosted migration replay.

If any critical step fails, leave sign-off unchecked and record the failure. Do not replace missing browser evidence with the automated test count.
