import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createWishlistService } from "./wishlist";

type RpcResult = { data: unknown; error: unknown };

function makeClient(rpc: (name: string, args: Record<string, unknown>) => RpcResult | Promise<RpcResult>) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return rpc(name, args);
    }),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const dbError = (code: string, message: string) => ({ code, message, details: null, hint: null });

describe("wishlist service", () => {
  it("saves and removes a listing", async () => {
    const { client, calls } = makeClient((name) => ({
      data: { listing_id: "listing-1", saved: name === "add_to_wishlist" },
      error: null,
    }));
    const service = createWishlistService(client);

    expect((await service.save("listing-1")).data).toEqual({ saved: true });
    expect((await service.remove("listing-1")).data).toEqual({ saved: false });
    expect(calls).toEqual([
      { name: "add_to_wishlist", args: { p_listing_id: "listing-1" } },
      { name: "remove_from_wishlist", args: { p_listing_id: "listing-1" } },
    ]);
  });

  it("shows the message written by the server for a known refusal", async () => {
    const { client } = makeClient(() => ({
      data: null,
      error: dbError("22023", "Only published listings can be saved"),
    }));
    const result = await createWishlistService(client).save("listing-1");
    expect(result.error?.code).toBe("invalid");
    expect(result.error?.message).toBe("Only published listings can be saved");
  });

  it("hides database text for an error the wishlist functions did not write", async () => {
    const { client } = makeClient(() => ({ data: null, error: dbError("XX000", "internal detail") }));
    const result = await createWishlistService(client).fetchWishlist();
    expect(result.error?.message).toBe("Your wishlist could not be loaded.");
  });

  it("maps the saved listings", async () => {
    const { client, calls } = makeClient(() => ({
      data: [
        {
          listing_id: "listing-1",
          title: "Desk lamp",
          listing_type: "sell",
          price: "2500.00",
          price_period: null,
          location: "Malabe",
          listing_status: "approved",
          saved_at: "2026-12-03T08:00:00Z",
        },
        {
          listing_id: "listing-2",
          title: null,
          listing_type: "exchange",
          price: null,
          price_period: null,
          location: null,
          listing_status: "deactivated",
          saved_at: "2026-12-02T08:00:00Z",
        },
      ],
      error: null,
    }));
    const result = await createWishlistService(client).fetchWishlist();
    expect(calls[0]).toEqual({ name: "list_my_wishlist", args: undefined });
    expect(result.data).toEqual([
      {
        listingId: "listing-1",
        title: "Desk lamp",
        type: "sell",
        price: 2500,
        pricePeriod: null,
        location: "Malabe",
        listingStatus: "approved",
        savedAt: "2026-12-03T08:00:00Z",
      },
      {
        listingId: "listing-2",
        title: "Listing",
        type: "exchange",
        price: null,
        pricePeriod: null,
        location: "",
        listingStatus: "deactivated",
        savedAt: "2026-12-02T08:00:00Z",
      },
    ]);
  });
});
