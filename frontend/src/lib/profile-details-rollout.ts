export type ProfileDetailsBuildEnvironment = {
  CF_PAGES?: string;
  CF_PAGES_BRANCH?: string;
  VITE_PROFILE_DETAILS_ENABLED?: string;
};

/**
 * Keep the new profile RPC contract off the production Pages build until the
 * production database has received its prerequisite migrations. Local builds
 * and non-production branch previews stay enabled for development/testing.
 * A later, explicit production rollout may opt in with the Pages environment
 * variable VITE_PROFILE_DETAILS_ENABLED=true after the database is ready.
 */
export function isProfileDetailsEnabledForBuild(env: ProfileDetailsBuildEnvironment): boolean {
  const isCloudflarePages = env.CF_PAGES === "1" || env.CF_PAGES_BRANCH !== undefined;
  if (!isCloudflarePages) return true;
  if (env.VITE_PROFILE_DETAILS_ENABLED === "true") return true;
  return Boolean(env.CF_PAGES_BRANCH && env.CF_PAGES_BRANCH !== "main");
}
