/**
 * Vikka email-link callback detection.
 *
 * Supabase Auth emails (confirmation, password recovery, email change) send
 * the user back to the app with one-time credentials in the URL. The
 * Supabase client consumes and clears those values while it starts up, so
 * this module runs at import time — before `./lib/supabase` is created —
 * and captures only what is needed to route and message the user.
 *
 * Security notes:
 * - Only the callback *type* and error codes are read here.
 * - Tokens are never stored, logged, or passed to components.
 * - Parameter parsing mirrors @supabase/auth-js `parseParametersFromURL`:
 *   hash parameters first, query-string parameters take precedence.
 */

export type AuthCallbackKind =
  /** Email confirmation link (type=signup). */
  | "confirmation"
  /** Password recovery link (type=recovery). */
  | "recovery"
  /** Email-change confirmation link. */
  | "email-change"
  /** Magic link sign-in (not offered in this release; handled safely). */
  | "magiclink"
  /** Invitation link (not offered in this release; handled safely). */
  | "invite"
  /** Expired, invalid or already-used link. */
  | "auth-error"
  /** The URL carries no auth callback. */
  | null;

export type AuthCallback = {
  kind: AuthCallbackKind;
  /** Supabase `error_code` when kind === "auth-error" (e.g. "otp_expired"). */
  errorCode: string | null;
  /** True when the URL carried one-time session material (access_token or code). */
  hasSessionParams: boolean;
};

const NO_CALLBACK: AuthCallback = { kind: null, errorCode: null, hasSessionParams: false };

function mergeParams(href: string): Record<string, string> {
  const result: Record<string, string> = {};
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return result;
  }
  const apply = (searchParams: URLSearchParams) =>
    searchParams.forEach((value, key) => {
      result[key] = value;
    });
  if (url.hash.startsWith("#")) {
    try {
      apply(new URLSearchParams(url.hash.slice(1)));
    } catch {
      // Hash is not a query string; ignore it like auth-js does.
    }
  }
  // Search parameters take precedence over hash parameters (auth-js parity).
  apply(url.searchParams);
  return result;
}

export function parseAuthCallback(href: string): AuthCallback {
  const params = mergeParams(href);
  const hasSessionParams = Boolean(params.access_token || params.code);
  const errorCode = params.error_code || null;

  if (params.error || params.error_description || errorCode) {
    return {
      kind: "auth-error",
      errorCode: errorCode || params.error || null,
      hasSessionParams,
    };
  }

  const type = params.type;
  let kind: AuthCallbackKind = null;
  if (type === "signup") kind = "confirmation";
  else if (type === "recovery") kind = "recovery";
  else if (type === "magiclink") kind = "magiclink";
  else if (type === "invite") kind = "invite";
  else if (typeof type === "string" && type.startsWith("email_change")) kind = "email-change";
  else if (hasSessionParams) kind = "confirmation"; // session material without a readable type

  return { kind, errorCode: null, hasSessionParams };
}

/**
 * Captured once at module load. This module is imported before the
 * Supabase client is constructed, so the one-time URL values are still
 * present when the classification runs.
 */
export const authCallback: AuthCallback =
  typeof window !== "undefined" ? parseAuthCallback(window.location.href) : NO_CALLBACK;

/** User-safe message for expired / invalid / already-used email links. */
export function authCallbackErrorMessage(callback: AuthCallback): string {
  switch (callback.errorCode) {
    case "otp_expired":
      return "That link has expired. Request a new confirmation or reset email.";
    case "access_denied":
      return "That link is invalid or was already used. Request a new one.";
    case "user_not_found":
      return "No account matches that link. Try logging in or creating an account.";
    default:
      return "We couldn't verify that link. It may be expired or already used. Request a new one.";
  }
}

/** Feedback shown when an email confirmation link completed successfully. */
export const confirmationSuccessMessage = "Email confirmed. Welcome to Vikka!";