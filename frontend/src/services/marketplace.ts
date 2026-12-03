/**
 * Read service for the public marketplace (Dasun, Day 1).
 *
 * Only approved listings are returned to guests and buyers. The database
 * row-level security does the filtering; the status filter here is an extra
 * guard and makes the intent explicit.
 *
 * Photos are signed through the Edge Function (see photos.ts); this service
 * never builds a public storage URL.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { LISTING_TYPE_LABELS, type ListingRecord, type ListingStatus, type ListingType } from "./listings";
import { fetchSignedPhotos, type ListingPhoto } from "./photos";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export type CategoryRecord = {
  id: number;
  slug: string;
  name: string;
  is_active: boolean;
  requires_condition: boolean;
  created_at: string;
};

export type ListingSummary = {
  id: string;
  title: string;
  description: string;
  type: ListingType;
  typeLabel: string;
  price: number;
  pricePeriod: string | null;
  location: string;
  condition: string;
  categoryId: number | null;
  categoryName: string;
  status: ListingStatus;
  sellerId: string;
  guaranteeOptions: string[];
  createdAt: string;
  rejectionReason: string | null;
  photos: ListingPhoto[];
};

export type BrowseFilter = {
  search?: string;
  type?: "all" | ListingType;
  categoryId?: number | null;
};

export const BROWSE_LIMIT = 60;

const LISTING_COLUMNS =
  "id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, rejection_reason, guarantee_options, created_at, updated_at";

export function formatPrice(listing: Pick<ListingSummary, "type" | "price" | "pricePeriod">): string {
  if (listing.type === "donate") return "Free";
  if (listing.type === "exchange" && listing.price === 0) return "Open to offers";

  const amount = `Rs. ${listing.price.toLocaleString("en-LK", { maximumFractionDigits: 2 })}`;
  if (listing.type === "rent") {
    const period = listing.pricePeriod === "day" || !listing.pricePeriod ? "day" : listing.pricePeriod;
    return `${amount} / ${period}`;
  }
  return amount;
}

export function createMarketplaceService(client: SupabaseClient) {
  async function fetchCategories(): Promise<ServiceResult<CategoryRecord[]>> {
    try {
      const { data, error } = await client
        .from("categories")
        .select("id, slug, name, is_active, requires_condition, created_at")
        .eq("is_active", true)
        .order("name", { ascending: true });

      if (error) return fail(toServiceError(error, "Categories could not be loaded."));
      return ok((data ?? []) as CategoryRecord[]);
    } catch (error) {
      return fail(toServiceError(error, "Categories could not be loaded. Please try again."));
    }
  }

  async function categoryNames(): Promise<Map<number, string>> {
    const names = new Map<number, string>();
    for (const category of (await fetchCategories()).data ?? []) names.set(category.id, category.name);
    return names;
  }

  function toSummary(
    listing: ListingRecord,
    names: Map<number, string>,
    photos: ListingPhoto[],
  ): ListingSummary {
    return {
      id: listing.id,
      title: listing.title,
      description: listing.description ?? "",
      type: listing.listing_type,
      typeLabel: LISTING_TYPE_LABELS[listing.listing_type] ?? listing.listing_type,
      price: Number(listing.price ?? 0),
      pricePeriod: listing.price_period,
      location: listing.location,
      condition: listing.condition ?? "",
      categoryId: listing.category_id,
      categoryName: listing.category_id ? (names.get(listing.category_id) ?? "Other") : "Other",
      status: listing.status,
      sellerId: listing.seller_id,
      guaranteeOptions: listing.guarantee_options ?? [],
      createdAt: listing.created_at,
      rejectionReason: listing.rejection_reason,
      photos,
    };
  }

  /** Approved listings, newest first, with their signed photos. */
  async function fetchApprovedListings(
    filter: BrowseFilter = {},
  ): Promise<ServiceResult<{ listings: ListingSummary[]; categories: CategoryRecord[] }>> {
    try {
      const categoriesResult = await fetchCategories();
      const names = new Map<number, string>();
      for (const category of categoriesResult.data ?? []) names.set(category.id, category.name);

      let query = client
        .from("listings")
        .select(LISTING_COLUMNS)
        .eq("status", "approved")
        .order("created_at", { ascending: false })
        .limit(BROWSE_LIMIT);

      if (filter.type && filter.type !== "all") query = query.eq("listing_type", filter.type);
      if (filter.categoryId) query = query.eq("category_id", filter.categoryId);

      const search = filter.search?.trim();
      if (search) {
        const escaped = search.replace(/[%,()]/g, " ");
        query = query.or(`title.ilike.%${escaped}%,description.ilike.%${escaped}%`);
      }

      const { data, error } = await query;
      if (error) return fail(toServiceError(error, "Listings could not be loaded."));

      const rows = ((data ?? []) as ListingRecord[]).filter((row) => row.status === "approved");
      const photosResult = await fetchSignedPhotos(client, rows.map((row) => row.id));
      const photos = photosResult.data ?? {};

      return ok({
        listings: rows.map((row) => toSummary(row, names, photos[row.id] ?? [])),
        categories: categoriesResult.data ?? [],
      });
    } catch (error) {
      return fail(toServiceError(error, "Listings could not be loaded. Please try again."));
    }
  }

  /** One approved listing. Missing, pending and private listings are not found. */
  async function fetchListingById(id: string): Promise<ServiceResult<ListingSummary>> {
    try {
      const { data, error } = await client
        .from("listings")
        .select(LISTING_COLUMNS)
        .eq("id", id)
        .eq("status", "approved")
        .maybeSingle();

      if (error) {
        return fail(
          toServiceError(
            error,
            "This listing could not be loaded.",
            "This listing is not available. It may still be waiting for approval.",
          ),
        );
      }
      if (!data) return fail({ code: "not_found", message: "This listing is not available." });

      const row = data as ListingRecord;
      const [names, photosResult] = await Promise.all([
        categoryNames(),
        fetchSignedPhotos(client, [row.id]),
      ]);

      return ok(toSummary(row, names, photosResult.data?.[row.id] ?? []));
    } catch (error) {
      return fail(toServiceError(error, "This listing could not be loaded. Please try again."));
    }
  }

  return { fetchCategories, fetchApprovedListings, fetchListingById, toSummary };
}

export type MarketplaceService = ReturnType<typeof createMarketplaceService>;
