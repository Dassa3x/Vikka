import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_RENTAL_GUARANTEES } from "../lib/guarantees";
import { createMarketplaceService } from "./marketplace";
function client() {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ["select", "eq", "order"]) chain[method] = vi.fn(() => chain);
  chain.then = vi.fn(resolve => resolve({ data: [], error: null }));
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
  const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
  const mock = { from: vi.fn(() => chain), rpc, functions: { invoke: vi.fn() } };
  return { service: createMarketplaceService(mock as unknown as SupabaseClient), mock, chain };
}
describe("Public marketplace queries", () => {
  it("passes search, type, category and pagination to the approved-only RPC", async () => {
    const { service, mock } = client();
    const result = await service.fetchApprovedListings({ search: " camera ", type: "rent", categoryId: 6, page: 2 });
    expect(result.error).toBeNull();
    expect(mock.rpc).toHaveBeenCalledWith("browse_listings", expect.objectContaining({ p_search: "camera", p_type: "rent", p_category_id: 6, p_offset: 12, p_limit: 12 }));
    expect(result.data?.listings).toEqual([]);
  });
  it("returns a real failure instead of sample listings on a query error", async () => {
    const { service, mock } = client();
    mock.rpc.mockResolvedValue({ data: null, error: { message: "offline" } });
    const result = await service.fetchApprovedListings();
    expect(result.data).toBeNull(); expect(result.error).not.toBeNull();
  });
  it("preserves legacy defaults but respects an explicitly empty owner choice", () => {
    const { service } = client();
    const listing = {
      id: "rental-1", seller_id: "seller-1", title: "Tripod", description: "",
      category_id: 1, listing_type: "rent" as const, price: 100, price_period: "day",
      estimated_item_value: null, listing_fee_amount: 0, listing_fee_basis: null, listing_fee_currency: "LKR" as const,
      listing_fee_status: "legacy_exempt" as const, listing_fee_policy_version: 0, listing_fee_revision: 0,
      listing_fee_confirmed_at: null, listing_fee_paid_at: null,
      location: "Malabe", condition: "Good", status: "approved" as const,
      rejection_reason: null, deactivated_at: null, guarantee_options: [],
      pickup_location: null, created_at: "2026-12-05T00:00:00Z", updated_at: "2026-12-05T00:00:00Z",
    };
    const legacy = service.toSummary({ ...listing, guarantee_options_explicit: false }, new Map(), []);
    expect(legacy.guaranteeOptions).toEqual([...DEFAULT_RENTAL_GUARANTEES]);

    const explicit = service.toSummary({ ...listing, guarantee_options_explicit: true }, new Map(), []);
    expect(explicit.guaranteeOptions).toEqual([]);
  });
  it("requires approved status on direct detail reads, including owner reads", async () => {
    const { service, chain } = client();
    const result = await service.fetchListingById("private-listing");
    expect(chain.eq).toHaveBeenCalledWith("status", "approved");
    expect(result.error?.code).toBe("not_found");
  });
});
