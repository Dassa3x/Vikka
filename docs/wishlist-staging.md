# Wishlist — staging implementation

## User flow

1. Open an approved listing from Browse.
2. Click **Save to wishlist** in the listing detail page. Guests are prompted to log in.
3. Open Dashboard → Wishlist to see saved items, price/type/location, View listing and Remove actions.
4. Refresh or return after login: the list is read from Supabase, not local component state or localStorage.
5. Unpublished/deactivated listings stay visible as unavailable and can be removed; their detail link is hidden.

This task adds detail-page saving, not save buttons on every browse card. Wishlist UI is now connected; the old prototype Wishlist empty-state route is no longer used.

## Security and reliability

Uses existing `add_to_wishlist`, `remove_from_wishlist`, `list_my_wishlist` RPCs. User identity comes from auth.uid(), never a caller-provided user ID. Existing direct-table restrictions and RLS remain intact; no database migration was required.

Auth changes replace the keyed private subtree. Old-account reads are ignored and pending component operations cannot populate the new account. A synchronous mutation lock prevents duplicate submissions. Failed mutations retain the displayed item state and show an error; unconfirmed responses are not displayed as successful. Loading failure does not claim the wishlist is empty. Refresh and retry are available.

## Verification

- Frontend: **277 tests / 20 files pass**, including 8 new wishlist UI tests.
- SQL: **812 pass / 0 fail / 31 files**, including 22 wishlist assertions.
- Typecheck / production build / diff whitespace checks pass.
- Live staging authenticated-role/JWT rollback probe: save, repeated save idempotence, separate user/admin empty lists, direct table denial, cross-user remove no-op, original user's persisted row after identity switch, and removal all passed.
- All live test identities/listings/wishlists rolled back. Existing users/data and production were not modified.

Component remount and auth-switch tests establish reload behavior with mocked APIs. The staging SQL probe establishes database persistence across identities. A real browser refresh/re-login walkthrough and phone rendering are still unverified; do not describe these as browser E2E results.

## Scope

Task 1 only. Prototype cleanup, full mobile audit and the remaining tasks are separate. No main merge, PR merge or production deployment is authorized by this task. Work remains on `arena/f88eb94a-vikka` and its staging preview.
