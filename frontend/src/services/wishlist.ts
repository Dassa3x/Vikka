/**
 * Wishlist.
 *
 * A signed-in student saves published listings. The list is private and every
 * read and write goes through the wishlist functions, which derive the student
 * from the session.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ListingType } from "./listings";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export type WishlistItem = {
  listingId: string;
  title: string;
  type: ListingType;
  price: number | null;
  pricePeriod: string | null;
  location: string;
  listingStatus: string;
  savedAt: string;
};

type WishlistRow = {
  listing_id: string;
  title: string | null;
  listing_type: ListingType;
  price: number | string | null;
  price_period: string | null;
  location: string | null;
  listing_status: string | null;
  saved_at: string;
};

function wishlistError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "22023", "P0002"].includes(raw?.code ?? "");
  return fail({
    ...service,
    code: known
      ? raw?.code === "42501"
        ? "permission_denied"
        : raw?.code === "P0002"
          ? "not_found"
          : "invalid"
      : service.code,
    message: known ? (raw?.message ?? fallback) : service.code === "unknown" ? fallback : service.message,
  });
}

export function createWishlistService(client: SupabaseClient) {
  async function save(listingId: string): Promise<ServiceResult<{ saved: boolean }>> {
    try {
      const { data, error } = await client.rpc("add_to_wishlist", { p_listing_id: listingId });
      if (error) return wishlistError(error, "The listing could not be saved.");
      return ok({ saved: (data as { saved?: boolean })?.saved === true });
    } catch (error) {
      return wishlistError(error, "The listing could not be saved. Please try again.");
    }
  }

  async function remove(listingId: string): Promise<ServiceResult<{ saved: boolean }>> {
    try {
      const { data, error } = await client.rpc("remove_from_wishlist", { p_listing_id: listingId });
      if (error) return wishlistError(error, "The listing could not be removed.");
      return ok({ saved: (data as { saved?: boolean })?.saved === true });
    } catch (error) {
      return wishlistError(error, "The listing could not be removed. Please try again.");
    }
  }

  async function fetchWishlist(): Promise<ServiceResult<WishlistItem[]>> {
    try {
      const { data, error } = await client.rpc("list_my_wishlist");
      if (error) return wishlistError(error, "Your wishlist could not be loaded.");
      return ok(
        ((data ?? []) as WishlistRow[]).map((row) => ({
          listingId: row.listing_id,
          title: row.title ?? "Listing",
          type: row.listing_type,
          price: row.price === null || row.price === undefined ? null : Number(row.price),
          pricePeriod: row.price_period,
          location: row.location ?? "",
          listingStatus: row.listing_status ?? "",
          savedAt: row.saved_at,
        })),
      );
    } catch (error) {
      return wishlistError(error, "Your wishlist could not be loaded. Please try again.");
    }
  }

  return { save, remove, fetchWishlist };
}

export type WishlistService = ReturnType<typeof createWishlistService>;
