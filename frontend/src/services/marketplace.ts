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
import { fail, ok, toServiceError, type ServiceError, type ServiceResult } from "./types";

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
  /**
   * True when the photo links for this listing could not be loaded. It is
   * different from an empty `photos` list, which means the listing really has
   * no photos.
   */
  photosFailed: boolean;
};

export type BrowseFilter = {
  search?: string;
  type?: "all" | ListingType;
  categoryId?: number | null;
};

export const BROWSE_LIMIT = 60;

export type BrowseResult = {
  listings: ListingSummary[];
  categories: CategoryRecord[];
  /**
   * Non-null when the photo links of some listings could not be loaded. The
   * listings themselves are returned either way; `photosFailed` says which
   * ones still need another try.
   */
  photoError: ServiceError | null;
};

export type ListingDetail = {
  listing: ListingSummary;
  /** Non-null when the photo links could not be loaded. */
  photoError: ServiceError | null;
  /**
   * Whether the seller is a confirmed student, read through the database
   * function. null when it could not be read: the UI then makes no claim.
   */
  sellerConfirmedStudent: boolean | null;
};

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
    photosFailed = false,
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
      photosFailed,
    };
  }

  /** Approved listings, newest first, with their signed photos. */
  async function fetchApprovedListings(filter: BrowseFilter = {}): Promise<ServiceResult<BrowseResult>> {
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
      const { photos, failedListingIds } = photosResult.data;
      const failed = new Set(failedListingIds);

      return ok({
        listings: rows.map((row) => toSummary(row, names, photos[row.id] ?? [], failed.has(row.id))),
        categories: categoriesResult.data ?? [],
        photoError: photosResult.error,
      });
    } catch (error) {
      return fail(toServiceError(error, "Listings could not be loaded. Please try again."));
    }
  }

  /**
   * For approved listings, whether the seller is a confirmed student. Only
   * approved listings are answered, so nothing about pending listings leaks.
   */
  async function fetchConfirmedStudentSellers(
    listingIds: string[],
  ): Promise<ServiceResult<Record<string, boolean>>> {
    const ids = Array.from(new Set(listingIds));
    if (ids.length === 0) return ok({});

    try {
      const { data, error } = await client.rpc("approved_listing_seller_status", { p_listing_ids: ids });
      if (error) return fail(toServiceError(error, "Seller verification could not be loaded."));

      const statuses: Record<string, boolean> = {};
      for (const row of (data ?? []) as Array<{ listing_id: string; seller_confirmed_student: boolean }>) {
        statuses[row.listing_id] = row.seller_confirmed_student === true;
      }
      return ok(statuses);
    } catch (error) {
      return fail(toServiceError(error, "Seller verification could not be loaded. Please try again."));
    }
  }

  /** One approved listing. Missing, pending and private listings are not found. */
  async function fetchListingById(id: string): Promise<ServiceResult<ListingDetail>> {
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
      const [names, photosResult, sellersResult] = await Promise.all([
        categoryNames(),
        fetchSignedPhotos(client, [row.id]),
        fetchConfirmedStudentSellers([row.id]),
      ]);

      return ok({
        listing: toSummary(
          row,
          names,
          photosResult.data.photos[row.id] ?? [],
          photosResult.data.failedListingIds.includes(row.id),
        ),
        photoError: photosResult.error,
        sellerConfirmedStudent: sellersResult.error ? null : sellersResult.data[row.id] === true,
      });
    } catch (error) {
      return fail(toServiceError(error, "This listing could not be loaded. Please try again."));
    }
  }

  return { fetchCategories, fetchApprovedListings, fetchListingById, fetchConfirmedStudentSellers, toSummary };
}

export type MarketplaceService = ReturnType<typeof createMarketplaceService>;
