import { fail, type ServiceResult } from "../services/types";

/** Last-resort UI boundary. Preserve expected service errors, sanitize throws. */
export async function safeServiceCall<T>(operation: () => Promise<ServiceResult<T>>): Promise<ServiceResult<T>> {
  try {
    const result = await operation();
    if (!result || typeof result !== "object" || !("data" in result) || !("error" in result)) {
      return fail({ code: "invalid_response", message: "The server response could not be confirmed. Refresh before trying again." });
    }
    return result;
  } catch {
    // Do not render raw exception messages (which can contain internal details).
    return fail({ code: "unexpected", message: "The operation could not be confirmed. Check your connection and refresh before trying again.", retryable: true });
  }
}
