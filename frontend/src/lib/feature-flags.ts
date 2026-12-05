// The Vite production build injects this flag using Cloudflare Pages branch
// context. Vitest/local builds do not inject it and default to enabled.
declare const __VIKKA_PROFILE_DETAILS_ENABLED__: boolean;

export const PROFILE_DETAILS_ENABLED =
  typeof __VIKKA_PROFILE_DETAILS_ENABLED__ === "undefined"
    ? true
    : __VIKKA_PROFILE_DETAILS_ENABLED__;
