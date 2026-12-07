import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createModerationService } from "./moderation";

const pendingRows = [
  {
    id: "listing-1",
    seller_id: "seller-1",
    seller_name: "Mira Fernando",
    title: "Scientific calculator",
    description: "Used for one semester.",
    category_id: 1,
    listing_type: "sell",
    price: 4500,
    price_period: null,
    estimated_item_value: null,
    listing_fee_amount: 225,
    listing_fee_basis: 4500,
    listing_fee_currency: "LKR",
    listing_fee_status: "fee_due",
    location: "Malabe",
    condition: "Good",
    guarantee_options: ["Return in same condition"],
    guarantee_options_explicit: true,
    created_at: "2026-12-04T10:00:00Z",
  },
  {
    id: "listing-2",
    seller_id: "seller-2",
    seller_name: null,
    title: "Notebook",
    description: null,
    category_id: null,
    listing_type: "donate",
    price: 0,
    price_period: null,
    estimated_item_value: null,
    listing_fee_amount: 0,
    listing_fee_basis: null,
    listing_fee_currency: "LKR",
    listing_fee_status: "donation",
    location: "CINEC Campus",
    condition: null,
    guarantee_options: [],
    guarantee_options_explicit: true,
    created_at: "2026-12-04T11:00:00Z",
  },
];

function queryChain(result: unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order"]) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(async () => result);
  builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

function makeClient() {
  const rpc = vi.fn(async (name: string) => {
    if (name !== "admin_list_pending_listings_with_fee") throw new Error(`Unexpected RPC: ${name}`);
    return { data: pendingRows, error: null };
  });
  const roleQuery = queryChain({ data: { role: "admin" }, error: null });
  const categoryQuery = queryChain({ data: [{ id: 1, name: "Calculators" }], error: null });
  const from = vi.fn((table: string) => {
    if (table === "user_roles") return roleQuery;
    if (table === "categories") return categoryQuery;
    throw new Error(`Unexpected table: ${table}`);
  });
  const invoke = vi.fn(async () => ({ data: { photos: {} }, error: null }));
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "admin-1" } }, error: null })) },
    from,
    rpc,
    functions: { invoke },
  } as unknown as SupabaseClient;
  return { client, from, rpc, service: createModerationService(client) };
}

describe("moderation service pending seller names", () => {
  it("loads pending listing names from the admin-only RPC without fetching profile rows", async () => {
    const fake = makeClient();
    const result = await fake.service.fetchPendingListings();

    expect(fake.rpc).toHaveBeenCalledWith("admin_list_pending_listings_with_fee");
    expect(fake.from).not.toHaveBeenCalledWith("profiles");
    if (result.error !== null) throw result.error;
    expect(result.data.listings).toMatchObject([
      {
        id: "listing-1",
        sellerId: "seller-1",
        sellerName: "Mira Fernando",
        categoryName: "Calculators",
        listingFeeAmount: 225,
        listingFeeBasis: 4500,
        listingFeeStatus: "fee_due",
      },
      {
        id: "listing-2",
        sellerId: "seller-2",
        sellerName: "Unknown seller",
        categoryName: "Other",
      },
    ]);
  });
});
