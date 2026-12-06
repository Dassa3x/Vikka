import { describe, expect, it } from "vitest";
import { isPendingListingSellerNamesEnabledForBuild } from "./pending-seller-names-rollout";

const stagingUrl = "https://fywxlfuusftsqbosxdzq.supabase.co";
const productionUrl = "https://vbaonyuafhdackzemgtf.supabase.co";

describe("pending-listing seller-name deployment rollout", () => {
  it("enables local development", () => {
    expect(isPendingListingSellerNamesEnabledForBuild({})).toBe(true);
  });

  it("enables Cloudflare builds that target the migrated staging database", () => {
    expect(isPendingListingSellerNamesEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/f88eb94a-vikka",
      VITE_SUPABASE_URL: `${stagingUrl}/`,
    })).toBe(true);
  });

  it("fails closed for Cloudflare builds that target the separate production database", () => {
    expect(isPendingListingSellerNamesEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_SUPABASE_URL: productionUrl,
    })).toBe(false);
  });

  it("fails closed when the Cloudflare database target is unknown", () => {
    expect(isPendingListingSellerNamesEnabledForBuild({ CF_PAGES: "1" })).toBe(false);
  });

  it("supports an explicit opt-in after a production migration is approved", () => {
    expect(isPendingListingSellerNamesEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "main",
      VITE_PENDING_LISTING_SELLER_NAMES_ENABLED: "true",
      VITE_SUPABASE_URL: productionUrl,
    })).toBe(true);
  });

  it("supports an explicit opt-out in staging", () => {
    expect(isPendingListingSellerNamesEnabledForBuild({
      CF_PAGES: "1",
      CF_PAGES_BRANCH: "arena/f88eb94a-vikka",
      VITE_PENDING_LISTING_SELLER_NAMES_ENABLED: "false",
      VITE_SUPABASE_URL: stagingUrl,
    })).toBe(false);
  });
});
