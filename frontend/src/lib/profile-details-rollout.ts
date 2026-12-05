export type ProfileDetailsBuildEnvironment = {
  CF_PAGES?: string;
  CF_PAGES_BRANCH?: string;
  VITE_PROFILE_DETAILS_ENABLED?: string;
  VITE_SUPABASE_URL?: string;
};

const STAGING_SUPABASE_URL = "https://fywxlfuusftsqbosxdzq.supabase.co";

/**
 * Vikka's Pages demo site currently uses the staging Supabase project in both
 * Cloudflare scopes. Enable this feature only when a Pages build targets that
 * database, whose schema is ready. Fail closed for the separate production DB
 * until its prerequisite migrations have been reviewed and applied. Local
 * builds stay enabled for development/testing; a deliberate override is
 * available after a future production database rollout.
 */
export function isProfileDetailsEnabledForBuild(env: ProfileDetailsBuildEnvironment): boolean {
  const isCloudflarePages = env.CF_PAGES === "1" || env.CF_PAGES_BRANCH !== undefined;
  if (!isCloudflarePages) return true;
  if (env.VITE_PROFILE_DETAILS_ENABLED === "true") return true;
  return env.VITE_SUPABASE_URL?.replace(/\/+$/, "") === STAGING_SUPABASE_URL;
}
