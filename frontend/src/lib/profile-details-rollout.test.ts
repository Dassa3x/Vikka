import { describe, expect, it } from "vitest";
import { isProfileDetailsEnabledForBuild } from "./profile-details-rollout";

const stagingUrl = "https://fywxlfuusftsqbosxdzq.supabase.co";
const productionUrl = "https://vbaonyuafhdackzemgtf.supabase.co";

describe("profile-details deployment rollout", () => {
  it("enables the feature for local development", () => {
    expect(isProfileDetailsEnabledForBuild({})).toBe(true);
  });

  it("enables branch previews that target the migrated staging database", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/f88eb94a-vikka",
      VITE_SUPABASE_URL: `${stagingUrl}/`,
    })).toBe(true);
  });

  it("enables the Vikka demo site when its Pages production scope targets staging", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_SUPABASE_URL: stagingUrl,
    })).toBe(true);
  });

  it("keeps the feature off when a Cloudflare build targets the unmigrated production DB", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_SUPABASE_URL: productionUrl,
    })).toBe(false);
  });

  it("fails closed if Cloudflare build context has no branch or staging URL", () => {
    expect(isProfileDetailsEnabledForBuild({ CF_PAGES: "1" })).toBe(false);
  });

  it("allows an explicit rollout opt-in after production DB readiness", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_PROFILE_DETAILS_ENABLED: "true",
      VITE_SUPABASE_URL: productionUrl,
    })).toBe(true);
  });
});
