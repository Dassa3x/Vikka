import { describe, expect, it } from "vitest";
import { isProfileEditorEnabledForBuild } from "./profile-editor-rollout";

describe("editable profile deployment rollout", () => {
  it("enables local development by default", () => {
    expect(isProfileEditorEnabledForBuild({})).toBe(true);
  });

  it("fails closed on Cloudflare until the profile-editor migration is rolled out", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/f88eb94a-vikka",
    })).toBe(false);
  });

  it("allows an explicit enable after the target database is ready", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/f88eb94a-vikka",
      VITE_PROFILE_EDITOR_ENABLED: "true",
    })).toBe(true);
  });

  it("supports an explicit opt-out", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      VITE_PROFILE_EDITOR_ENABLED: "false",
    })).toBe(false);
  });
});
