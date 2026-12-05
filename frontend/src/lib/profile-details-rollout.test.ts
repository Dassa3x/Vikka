import { describe, expect, it } from "vitest";
import { isProfileDetailsEnabledForBuild } from "./profile-details-rollout";

describe("profile-details deployment rollout", () => {
  it("enables the feature for local development", () => {
    expect(isProfileDetailsEnabledForBuild({})).toBe(true);
  });

  it("enables the feature for non-production Cloudflare branch previews", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/f88eb94a-vikka",
    })).toBe(true);
  });

  it("keeps the feature off on the main production branch by default", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
    })).toBe(false);
  });

  it("fails closed if Cloudflare build context has no branch name", () => {
    expect(isProfileDetailsEnabledForBuild({ CF_PAGES: "1" })).toBe(false);
  });

  it("allows an explicit rollout opt-in after production DB readiness", () => {
    expect(isProfileDetailsEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_PROFILE_DETAILS_ENABLED: "true",
    })).toBe(true);
  });
});
