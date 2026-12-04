import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase client for the browser.
 *
 * The URL may be absolute (a hosted project) or a path such as "/sb" when the
 * dev server proxies the API, so the preview works without the browser ever
 * calling localhost. Only the publishable key is used here; the service-role
 * key must never be put in a VITE_ variable.
 */

const rawUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
export const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

function resolveUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith("/")) return `${window.location.origin}${value}`;
  return value;
}

/** Read a recovery session out of the URL fragment, used only by the tooling page. */
export function readRecoveryParams(hash: string): { accessToken: string; refreshToken: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (!accessToken || !refreshToken) return null;
  return { accessToken, refreshToken };
}

export const supabaseUrl = resolveUrl(rawUrl);
export const isSupabaseConfigured = Boolean(supabaseUrl && publishableKey);

let client: SupabaseClient | null = null;

/** Returns the shared client, or null when the environment is not configured. */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  client ??= createClient(supabaseUrl!, publishableKey!, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return client;
}
