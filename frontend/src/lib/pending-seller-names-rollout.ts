export type PendingSellerNamesBuildEnvironment = {
  CF_PAGES?: string;
  CF_PAGES_BRANCH?: string;
  VITE_PENDING_LISTING_SELLER_NAMES_ENABLED?: string;
  VITE_SUPABASE_URL?: string;
};

const STAGING_SUPABASE_URL = "https://fywxlfuusftsqbosxdzq.supabase.co";

/**
 * The submitter-name RPC is installed on staging first. Keep Cloudflare builds
 * pointed at the separate, unmigrated production database on the old queue
 * query until that database receives an explicitly authorized migration.
 */
export function isPendingListingSellerNamesEnabledForBuild(
  env: PendingSellerNamesBuildEnvironment,
): boolean {
  const isCloudflarePages = env.CF_PAGES === "1" || env.CF_PAGES_BRANCH !== undefined;
  if (!isCloudflarePages) return true;
  if (env.VITE_PENDING_LISTING_SELLER_NAMES_ENABLED === "true") return true;
  if (env.VITE_PENDING_LISTING_SELLER_NAMES_ENABLED === "false") return false;
  return env.VITE_SUPABASE_URL?.replace(/\/+$/, "") === STAGING_SUPABASE_URL;
}
