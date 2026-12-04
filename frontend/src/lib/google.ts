/**
 * Google sign-in.
 *
 * Supabase runs the OAuth handshake. The browser is sent to Google, comes back
 * to the app's own origin with `?code=...`, and the Supabase client turns that
 * code into a session (detectSessionInUrl). Everything after that is the same
 * account model as email and password: a confirmed address is all the
 * marketplace needs, and the role comes from public.user_roles — a Google
 * sign-in never grants anything more than a regular account.
 *
 * Supabase links an OAuth identity to an existing user automatically when the
 * verified email matches, so an account that already exists keeps its id,
 * its role and everything it owns.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Where Supabase sends the browser back to. Must be on the project's allow list. */
export function oauthRedirectTo(): string {
  return `${window.location.origin}/`;
}

/**
 * Starts the redirect to Google.
 *
 * Returns null when the browser is on its way, otherwise a plain message for
 * the form. The redirect is required rather than a popup: it works the same in
 * every browser and on every device, and the preview iframe does not get in
 * its way.
 */
export async function startGoogleSignIn(client: SupabaseClient): Promise<string | null> {
  try {
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: oauthRedirectTo(),
        // Ask Google for an account picker every time, so a shared browser does
        // not silently sign the next person in as the previous one.
        queryParams: { prompt: "select_account" },
      },
    });

    if (error) {
      return googleMessage(error);
    }

    // No error means the browser is navigating to Google now.
    return null;
  } catch (error) {
    return googleMessage(error);
  }
}

/** Turns a Supabase/Google failure into one sentence a person can act on. */
export function googleMessage(error: unknown): string {
  const known = error as { message?: string; code?: string; status?: number } | null;
  const text = `${known?.message ?? ""} ${known?.code ?? ""}`.toLowerCase();

  if (text.includes("provider is not enabled") || text.includes("unsupported provider")) {
    return "Google sign-in is not switched on for this site yet. Use your email and password for now.";
  }
  if (text.includes("access_denied") || text.includes("cancel")) {
    return "Google sign-in was cancelled. You can try again, or log in with your email and password.";
  }
  if (text.includes("redirect") && (text.includes("not allowed") || text.includes("invalid"))) {
    return "This address is not on the allowed list for Google sign-in. Open the site at its usual address and try again.";
  }
  if (known?.status === 429 || text.includes("rate limit")) {
    return "Too many sign-in attempts just now. Please wait a minute and try again.";
  }
  return known?.message || "Google sign-in could not be started. Please try again, or use your email and password.";
}

/** Reads the OAuth result out of the URL once Supabase has consumed it. */
export function oauthResultFromUrl(search: string, hash: string): { error: string } | null {
  const params = new URLSearchParams(search);
  const hashParams = new URLSearchParams(hash.replace(/^#/, ""));

  const denied = params.get("error") || hashParams.get("error");
  if (!denied) return null;

  const description = params.get("error_description") || hashParams.get("error_description") || "";
  return { error: googleMessage({ message: `${denied} ${description}`.trim(), code: denied }) };
}

/** Removes the OAuth parameters so a refresh does not replay them. */
export function clearOAuthParams(): void {
  const url = new URL(window.location.href);
  for (const key of ["code", "error", "error_description", "error_code", "state"]) {
    url.searchParams.delete(key);
  }
  url.hash = "";
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
}
