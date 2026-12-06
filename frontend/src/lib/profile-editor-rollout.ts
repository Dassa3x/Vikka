export type ProfileEditorBuildEnvironment = {
  CF_PAGES?: string;
  CF_PAGES_BRANCH?: string;
  VITE_PROFILE_EDITOR_ENABLED?: string;
};

/**
 * The editable profile needs a new private-profile RPC and Storage bucket.
 * Enable it in local development; Cloudflare builds fail closed until that
 * schema migration has been applied to their target database and the rollout
 * flag is explicitly set.
 */
export function isProfileEditorEnabledForBuild(env: ProfileEditorBuildEnvironment): boolean {
  const isCloudflarePages = env.CF_PAGES === "1" || env.CF_PAGES_BRANCH !== undefined;
  if (env.VITE_PROFILE_EDITOR_ENABLED === "true") return true;
  if (env.VITE_PROFILE_EDITOR_ENABLED === "false") return false;
  return !isCloudflarePages;
}
