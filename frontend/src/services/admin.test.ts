import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createAdminService } from "./admin";

type RpcResponse = { data: unknown; error: unknown };
type RpcHandler = (args?: Record<string, unknown>) => RpcResponse | Promise<RpcResponse>;

function makeClient(handlers: Record<string, RpcHandler>) {
  const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
  const client = {
    rpc: vi.fn(async (name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args });
      const handler = handlers[name];
      if (!handler) throw new Error(`unexpected RPC ${name}`);
      return handler(args);
    }),
  } as unknown as SupabaseClient;
  return { calls, service: createAdminService(client) };
}

const settings = {
  marketplace_rules: "Meet safely and follow campus rules.",
  prohibited_items: "Weapons, illegal drugs and stolen items.",
  limits: {
    max_listing_photos: 4,
    max_photo_bytes: "9437184",
    max_title_chars: 100,
    max_description_chars: 1200,
    max_price: "250000",
    max_guarantee_options: 5,
  },
  updated_at: "2026-12-04T12:00:00Z",
};

describe("admin service RPC contracts", () => {
  it("maps live dashboard counts from admin_dashboard_counts", async () => {
    const fake = makeClient({
      admin_dashboard_counts: () => ({
        data: { pending_listings: "3", open_reports: 4, open_disputes: 2, overdue_rentals: "1" },
        error: null,
      }),
    });
    const result = await fake.service.fetchDashboardCounts();
    expect(fake.calls).toEqual([{ name: "admin_dashboard_counts", args: undefined }]);
    expect(result.data).toEqual({ pendingListings: 3, openReports: 4, openDisputes: 2, overdueRentals: 1 });
  });

  it("uses the public settings RPC and maps numeric JSON limits", async () => {
    const fake = makeClient({ get_marketplace_settings: () => ({ data: settings, error: null }) });
    const result = await fake.service.fetchMarketplaceSettings();
    expect(fake.calls).toEqual([{ name: "get_marketplace_settings", args: undefined }]);
    expect(result.data).toEqual({
      marketplaceRules: settings.marketplace_rules,
      prohibitedItems: settings.prohibited_items,
      limits: {
        maxListingPhotos: 4,
        maxPhotoBytes: 9437184,
        maxTitleChars: 100,
        maxDescriptionChars: 1200,
        maxPrice: 250000,
        maxGuaranteeOptions: 5,
      },
      updatedAt: settings.updated_at,
    });
  });

  it("sends settings using the SQL RPC's named arguments", async () => {
    const fake = makeClient({ admin_update_marketplace_settings: () => ({ data: settings, error: null }) });
    const result = await fake.service.updateMarketplaceSettings({
      marketplaceRules: settings.marketplace_rules,
      prohibitedItems: settings.prohibited_items,
      limits: {
        maxListingPhotos: 4,
        maxPhotoBytes: 9437184,
        maxTitleChars: 100,
        maxDescriptionChars: 1200,
        maxPrice: 250000,
        maxGuaranteeOptions: 5,
      },
      updatedAt: settings.updated_at,
    }, "  Align limits with the new listing guide.  ");
    expect(fake.calls[0]).toEqual({
      name: "admin_update_marketplace_settings",
      args: {
        p_marketplace_rules: settings.marketplace_rules,
        p_prohibited_items: settings.prohibited_items,
        p_max_listing_photos: 4,
        p_max_photo_bytes: 9437184,
        p_max_title_chars: 100,
        p_max_description_chars: 1200,
        p_max_price: 250000,
        p_max_guarantee_options: 5,
        p_reason: "Align limits with the new listing guide.",
      },
    });
    expect(result.data?.limits.maxPhotoBytes).toBe(9437184);
  });

  it("loads user moderation history through the admin-only RPC", async () => {
    const fake = makeClient({
      admin_list_user_moderation_actions: () => ({
        data: [{
          id: "action-1", user_id: "user-1", actor_id: "admin-1", actor_name: "Admin",
          action: "suspended", reason: "Repeated unsafe conduct.", created_at: "2026-12-04T12:00:00Z",
        }],
        error: null,
      }),
    });
    const result = await fake.service.fetchUserModerationActions("user-1");
    expect(fake.calls).toEqual([{ name: "admin_list_user_moderation_actions", args: { p_user_id: "user-1" } }]);
    expect(result.data?.[0]).toEqual({
      id: "action-1", userId: "user-1", actorId: "admin-1", actorName: "Admin",
      action: "suspended", reason: "Repeated unsafe conduct.", createdAt: "2026-12-04T12:00:00Z",
    });
  });
});
