import { effectiveRentalGuarantees, rentalGuarantees } from "../lib/guarantees";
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

export const BROWSE_SORTS = ["newest", "oldest", "price_asc", "price_desc", "title"] as const;
export type BrowseSort = (typeof BROWSE_SORTS)[number];

/** Rows per page. The database caps a request at BROWSE_MAX_PAGE_SIZE. */
export const BROWSE_PAGE_SIZE = 12;
export const BROWSE_MAX_PAGE_SIZE = 60;

export type BrowseFilter = {
  search?: string;
  type?: "all" | ListingType;
  categoryId?: number | null;
  /** Rupees; a listing without a price (an exchange without an amount) is excluded when set. */
  minPrice?: number | null;
  maxPrice?: number | null;
  conditions?: string[];
  sort?: BrowseSort;
  /** 1-based page number. */
  page?: number;
  pageSize?: number;
};

export type BrowseResult = {
  listings: ListingSummary[];
  categories: CategoryRecord[];
  /** Number of listings that match the filters, across all pages. */
  total: number;
  page: number;
  pageSize: number;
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
  "id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status, rejection_reason, guarantee_options, guarantee_options_explicit, created_at, updated_at";

type BrowseRow = Omit<ListingRecord, "rejection_reason" | "deactivated_at"> & { total_count: number | string };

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
    listing: Omit<ListingRecord, "rejection_reason" | "deactivated_at">,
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
      guaranteeOptions: listing.listing_type === "rent"
        ? listing.guarantee_options_explicit === undefined
          ? rentalGuarantees(listing.guarantee_options ?? [])
          : effectiveRentalGuarantees(listing.guarantee_options ?? [], listing.guarantee_options_explicit)
        : listing.guarantee_options ?? [],
      createdAt: listing.created_at,
      rejectionReason: null,
      photos,
      photosFailed,
    };
  }

  /**
   * Approved listings for the browse screen. Search, every filter, the sort
   * order and the page are applied by the database (public.browse_listings);
   * the browser only sends what the user chose.
   */
  async function fetchApprovedListings(filter: BrowseFilter = {}): Promise<ServiceResult<BrowseResult>> {
    const pageSize = Math.min(Math.max(1, Math.trunc(filter.pageSize ?? BROWSE_PAGE_SIZE)), BROWSE_MAX_PAGE_SIZE);
    const page = Math.max(1, Math.trunc(filter.page ?? 1));
    const sort = BROWSE_SORTS.includes(filter.sort as BrowseSort) ? (filter.sort as BrowseSort) : "newest";
    const minPrice = Number.isFinite(filter.minPrice) ? (filter.minPrice as number) : null;
    const maxPrice = Number.isFinite(filter.maxPrice) ? (filter.maxPrice as number) : null;
    const conditions = (filter.conditions ?? []).map((value) => value.trim()).filter(Boolean);

    try {
      const categoriesResult = await fetchCategories();
      const names = new Map<number, string>();
      for (const category of categoriesResult.data ?? []) names.set(category.id, category.name);

      const { data, error } = await client.rpc("browse_listings", {
        p_search: filter.search?.trim() || null,
        p_type: filter.type && filter.type !== "all" ? filter.type : null,
        p_category_id: filter.categoryId ?? null,
        p_min_price: minPrice,
        p_max_price: maxPrice,
        p_conditions: conditions.length > 0 ? conditions : null,
        p_sort: sort,
        p_limit: pageSize,
        p_offset: (page - 1) * pageSize,
      });
      if (error) return fail(toServiceError(error, "Listings could not be loaded."));

      const rows = (data ?? []) as BrowseRow[];
      const total = rows.length > 0 ? Number(rows[0].total_count) : 0;
      const photosResult = await fetchSignedPhotos(client, rows.map((row) => row.id));
      const { photos, failedListingIds } = photosResult.data;
      const failed = new Set(failedListingIds);

      return ok({
        listings: rows.map((row) => toSummary(row, names, photos[row.id] ?? [], failed.has(row.id))),
        categories: categoriesResult.data ?? [],
        total,
        page,
        pageSize,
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
