import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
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
  it("requires approved status on direct detail reads, including owner reads", async () => {
    const { service, chain } = client();
    const result = await service.fetchListingById("private-listing");
    expect(chain.eq).toHaveBeenCalledWith("status", "approved");
    expect(result.error?.code).toBe("not_found");
  });
});
