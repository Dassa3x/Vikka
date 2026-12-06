import { describe, expect, it } from "vitest";
import { isProfileEditorEnabledForBuild } from "./profile-editor-rollout";

const stagingUrl = "https://fywxlfuusftsqbosxdzq.supabase.co";
const productionUrl = "https://vbaonyuafhdackzemgtf.supabase.co";

describe("editable profile deployment rollout", () => {
  it("enables local development by default", () => {
    expect(isProfileEditorEnabledForBuild({})).toBe(true);
  });

  it("enables Cloudflare builds that target the migrated staging database", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/profile-edit",
      VITE_SUPABASE_URL: `${stagingUrl}/`,
    })).toBe(true);
  });

  it("keeps the editor off for the separate production database until its schema is rolled out", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_SUPABASE_URL: productionUrl,
    })).toBe(false);
  });

  it("fails closed if Cloudflare build context has no known database target", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
    })).toBe(false);
  });

  it("allows an explicit enable after another target database is ready", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_PROFILE_EDITOR_ENABLED: "true",
      VITE_SUPABASE_URL: productionUrl,
    })).toBe(true);
  });

  it("supports an explicit opt-out", () => {
    expect(isProfileEditorEnabledForBuild({
      CF_PAGES: "1",
      VITE_PROFILE_EDITOR_ENABLED: "false",
      VITE_SUPABASE_URL: stagingUrl,
    })).toBe(false);
  });
});
