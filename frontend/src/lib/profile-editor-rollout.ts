export type ProfileEditorBuildEnvironment = {
  CF_PAGES?: string;
  CF_PAGES_BRANCH?: string;
  VITE_PROFILE_EDITOR_ENABLED?: string;
  VITE_SUPABASE_URL?: string;
};

const STAGING_SUPABASE_URL = "https://fywxlfuusftsqbosxdzq.supabase.co";

/**
 * The editable profile needs a private-profile RPC and Storage bucket.
 * Enable it locally and in Cloudflare builds that target the migrated staging
 * project. Keep it fail-closed for the separate production database until its
 * migrations have been reviewed and applied; an explicit flag can opt in after
 * that rollout.
 */
export function isProfileEditorEnabledForBuild(env: ProfileEditorBuildEnvironment): boolean {
  const isCloudflarePages = env.CF_PAGES === "1" || env.CF_PAGES_BRANCH !== undefined;
  if (env.VITE_PROFILE_EDITOR_ENABLED === "true") return true;
  if (env.VITE_PROFILE_EDITOR_ENABLED === "false") return false;
  if (!isCloudflarePages) return true;
  return env.VITE_SUPABASE_URL?.replace(/\/+$/, "") === STAGING_SUPABASE_URL;
}
