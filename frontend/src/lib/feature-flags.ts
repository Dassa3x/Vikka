// The Vite production build injects this flag using Cloudflare Pages branch
// context. Vitest/local builds do not inject it and default to enabled.
declare const __VIKKA_PROFILE_DETAILS_ENABLED__: boolean;

export const PROFILE_DETAILS_ENABLED =
  typeof __VIKKA_PROFILE_DETAILS_ENABLED__ === "undefined"
    ? true
    : __VIKKA_PROFILE_DETAILS_ENABLED__;

// Pending-review submitter names require a restricted database RPC that is
// intentionally staged before any migration is authorized for production.
declare const __VIKKA_PENDING_LISTING_SELLER_NAMES_ENABLED__: boolean;

export const PENDING_LISTING_SELLER_NAMES_ENABLED =
  typeof __VIKKA_PENDING_LISTING_SELLER_NAMES_ENABLED__ === "undefined"
    ? true
    : __VIKKA_PENDING_LISTING_SELLER_NAMES_ENABLED__;

// The editable profile needs its own rollout because its RPC and private
// profile-photo bucket are newer than the existing signup profile schema.
declare const __VIKKA_PROFILE_EDITOR_ENABLED__: boolean;

export const PROFILE_EDITOR_ENABLED =
  typeof __VIKKA_PROFILE_EDITOR_ENABLED__ === "undefined"
    ? true
    : __VIKKA_PROFILE_EDITOR_ENABLED__;
