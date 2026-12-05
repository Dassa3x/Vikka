# Task 3 — mobile code-level audit

> Current cross-feature status and final walkthrough: [Demo readiness report](demo-readiness-report.md) and [acceptance checklist](demo-acceptance-checklist.md). Counts below describe the original task snapshot.

## Scope

Source/CSS review and component behavior tests only. No real browser rendering, phone screenshots, iOS Safari testing or cross-browser acceptance was performed. This report must not be used as proof that every viewport fits.

## Findings and fixes

| Finding | Change |
| --- | --- |
| Mobile rule hid every direct ghost/primary navigation button, including guest login | Explicit mobile-visible header-login selector; hide only header search (browse remains in navigation); compact logo and constrained account-name text |
| Mobile sidebar rule hid admin navigation, with no admin-specific mobile replacement | Admin navigation and marketplace return button remain visible, wrap and retain usable control heights |
| Long names, titles, errors and action labels could force grid/flex width | Min-width:0 on relevant content children, wrapping labels/text, flexible panel headings and portal heading/actions |
| Fixed 47px generic input min-height affected checkboxes/radios | Explicit 20px checkbox/radio size and flex basis; row labels provide additional clickable area |
| Long guarantee text was clipped in single-line fields | Multi-line textareas for fixed defaults and owner alternatives; read-only defaults remain read-only |
| Calendar grid intrinsic sizing could force wider columns | Seven minmax(0,1fr) columns, reduced narrow-screen gaps, 44px day height and 44px month controls |
| Request modal used viewport units without dynamic-viewport override | vh fallback plus dvh height cap, safe-area-aware form padding, internal scrolling and overscroll containment |
| Request modal allowed background scrolling/focus escape | Body scroll lock, initial focus, Tab/Shift-Tab containment, Escape dismissal except while busy, focus/overflow restoration |
| Open navigation could exceed short/landscape screens | Viewport-limited scrolling for public menu, dynamic viewport limit for dashboard menu |
| Narrow cards/footer/actions could clip | Flexible/wrapping actions, narrower small-screen panels, one-column stats below 380px, 44px footer link/button minimum height |

No viewport-level overflow-x:hidden was added to disguise overflow. Calendar day *height* is 44px; widths remain adaptive on very narrow screens, so this is not a blanket touch-target compliance claim.

## Verification

- Frontend: **286 tests / 22 files passed**.
- Typecheck and production build passed.
- New component tests cover modal focus cycling, busy Escape behavior, scroll restoration and the explicit guest-login action.
- These use jsdom, which does not perform browser layout. No assertion here claims rendered width/height or visual compatibility.
- Existing auth, listing, agreement, request, wishlist and community tests remain passing.
- No backend migrations or data changes. No production deployment or PR/main merge.

## Required browser/device acceptance (all still pending)

Test widths 320, 360, 390, 430, 768, 1024 and desktop 1440px. Include Android Chrome and iPhone Safari, portrait/landscape, browser toolbar changes, software keyboard open and 200% zoom.

- Public navigation: guest login, long account name, menu/categories and menu scrolling.
- Customer and admin dashboard navigation remains reachable.
- Long listing titles, price labels, errors and guarantee text remain readable without page-level sideways scrolling.
- Listing/photo form, file picker, guarantee textareas, consent checkbox and keyboard focus visibility.
- Rental calendar selection, booked dates, long terms link, modal internal scrolling and close/submit reachability with keyboard open.
- Profile/auth fields, wishlist cards, notifications, reports and rating controls.
- Footer legal links and agreement page; browser back/forward and focus after closing request dialog.

Task 3's code-level scope is complete; real device/browser acceptance remains a separate gate. Tasks 4 and 5 are not marked complete by this report.
