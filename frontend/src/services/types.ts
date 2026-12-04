/**
 * Result and error shapes shared by every Vikka service.
 *
 * Services never throw for an expected failure: they return
 * `{ data: null, error }` so the UI can show the real reason instead of a
 * success toast. `cause` keeps the original error for the console only.
 */

export type ServiceError = {
  /** Machine-readable reason, for example "validation" or "upload_failed". */
  code: string;
  /** Text that is safe to show to the user. */
  message: string;
  /** Original error (never rendered). */
  cause?: unknown;
  /** True when trying the same action again can succeed. */
  retryable?: boolean;
  /** Per-field messages for validation errors. */
  fields?: Record<string, string>;
};

export type ServiceResult<T> = { data: T; error: null } | { data: null; error: ServiceError };

/**
 * A result for data that is still useful when part of it failed, for example
 * a list of listings whose photos could not be signed. `data` is always
 * present; `error` is non-null when something in it is missing, and the
 * caller decides how to show both. Never use this to report a success with
 * an error.
 */
export type PartialResult<T> = { data: T; error: ServiceError | null };

export const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null });

export const fail = <T = never>(error: ServiceError): ServiceResult<T> => ({
  data: null,
  error,
});

type RawError = {
  code?: string;
  message?: string;
  hint?: string;
  name?: string;
  status?: number;
  context?: { status?: number };
};

/**
 * Converts a Supabase / Postgres / Storage error into a ServiceError.
 * `deniedMessage` replaces the raw database text for permission failures so
 * the user never sees "row-level security policy".
 */
export function toServiceError(
  error: unknown,
  fallbackMessage: string,
  deniedMessage = "You do not have permission to do that.",
): ServiceError {
  if (!error) return { code: "unknown", message: fallbackMessage, retryable: true };

  const raw = error as RawError;
  const code = raw.code ?? "";

  // public.require_marketplace_access sends this hint when the account has not
  // confirmed its email address. Its message is written for people and is safe
  // to show as it is.
  if (raw.hint === "email_confirmation") {
    return { code: "email_confirmation", message: raw.message || fallbackMessage, cause: error };
  }
  // Older builds of the database used this hint for the same refusal.
  if (raw.hint === "student_eligibility") {
    return { code: "email_confirmation", message: raw.message || fallbackMessage, cause: error };
  }
  const name = raw.name ?? "";
  const status = raw.status ?? raw.context?.status;

  if (name === "AuthSessionMissingError" || code === "not_authenticated") {
    return { code: "not_authenticated", message: "Please log in again.", cause: error };
  }
  if (name === "FunctionsFetchError" || name === "TypeError" || code === "network") {
    return {
      code: "network",
      message: "Could not reach the server. Check your connection and try again.",
      cause: error,
      retryable: true,
    };
  }
  if (code === "42501" || status === 403 || status === 401) {
    return { code: "permission_denied", message: deniedMessage, cause: error };
  }
  if (code === "23505") {
    return { code: "duplicate", message: "That record already exists.", cause: error };
  }
  if (code === "PGRST116" || code === "P0002") {
    return { code: "not_found", message: fallbackMessage, cause: error };
  }
  if (code === "23514" || code === "22023" || code.startsWith("22")) {
    return { code: "invalid", message: raw.message || fallbackMessage, cause: error };
  }
  if (status !== undefined && status >= 500) {
    return {
      code: "server",
      message: "The server could not complete this action. Please try again.",
      cause: error,
      retryable: true,
    };
  }

  return {
    code: "unknown",
    message: raw.message || fallbackMessage,
    cause: error,
    retryable: true,
  };
}
