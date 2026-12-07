/**
 * Moderation service (Irushi, Day 1).
 *
 * The admin queue reads pending listings and their photos, and every decision
 * goes through the security-definer functions in the database. The service
 * never writes listing status directly, so the audit row and the decision
 * stay in one transaction.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { PENDING_LISTING_SELLER_NAMES_ENABLED } from "../lib/feature-flags";
import { effectiveRentalGuarantees } from "../lib/guarantees";
import { LISTING_TYPE_LABELS, type ListingRecord, type ListingType } from "./listings";
import { fetchSignedPhotos, type ListingPhoto } from "./photos";
import { fail, ok, toServiceError, type ServiceError, type ServiceResult } from "./types";

export type ModerationDecision = "approved" | "rejected";

export type PendingListing = {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  description: string;
  type: ListingType;
  typeLabel: string;
  price: number;
  pricePeriod: string | null;
  estimatedItemValue: number | null;
  listingFeeAmount: number;
  listingFeeBasis: number | null;
  listingFeeCurrency: "LKR";
  listingFeeStatus: string;
  location: string;
  condition: string;
  categoryId: number | null;
  categoryName: string;
  guaranteeOptions: string[];
  createdAt: string;
  photos: ListingPhoto[];
  /**
   * True when the photo links could not be loaded. An empty `photos` list
   * with `photosFailed` false means the listing was submitted without photos.
   */
  photosFailed: boolean;
};

export type PendingQueue = {
  listings: PendingListing[];
  /** Non-null when the photo links of some listings could not be loaded. */
  photoError: ServiceError | null;
};

export type ModerationLogEntry = {
  id: string;
  listingId: string;
  actorId: string;
  previousStatus: string;
  newStatus: string;
  reason: string | null;
  createdAt: string;
};

export const MAX_REJECTION_REASON = 1000;

const LISTING_COLUMNS =
  "id, seller_id, title, description, category_id, listing_type, price, price_period, estimated_item_value, listing_fee_amount, listing_fee_basis, listing_fee_currency, listing_fee_status, location, condition, status, rejection_reason, guarantee_options, guarantee_options_explicit, created_at, updated_at";

type PendingListingRecord = Pick<
  ListingRecord,
  | "id"
  | "seller_id"
  | "title"
  | "description"
  | "category_id"
  | "listing_type"
  | "price"
  | "price_period"
  | "estimated_item_value"
  | "listing_fee_amount"
  | "listing_fee_basis"
  | "listing_fee_currency"
  | "listing_fee_status"
  | "location"
  | "condition"
  | "guarantee_options"
  | "guarantee_options_explicit"
  | "created_at"
> & { seller_name?: string | null };

/** Messages written by the moderation functions are safe to show as they are. */
function decisionError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known =
    raw?.code === "42501" || raw?.code === "22023" || raw?.code === "P0001" || raw?.code === "P0002";
  return fail({
    ...service,
    code: known ? (raw?.code === "42501" ? "permission_denied" : "invalid") : service.code,
    message: known && raw?.message ? raw.message : service.message,
  });
}

export function createModerationService(client: SupabaseClient) {
  /**
   * Row-level security hides pending listings from non-admins without an
   * error, so the role is checked first and the caller gets a clear refusal
   * instead of an empty queue.
   */
  async function requireAdmin(): Promise<ServiceResult<true>> {
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) {
      return fail({ code: "not_authenticated", message: "Please log in as an admin." });
    }

    const { data, error } = await client
      .from("user_roles")
      .select("role")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (error) return fail(toServiceError(error, "Your role could not be checked."));
    if ((data as { role: string } | null)?.role !== "admin") {
      return fail({ code: "permission_denied", message: "Only admins can open the approval queue." });
    }
    return ok(true);
  }

  /** Pending listings with their photos, oldest first. Admin only. */
  async function fetchPendingListings(): Promise<ServiceResult<PendingQueue>> {
    try {
      const access = await requireAdmin();
      if (access.error) return fail(access.error);

      let data: unknown;
      let error: unknown;
      if (PENDING_LISTING_SELLER_NAMES_ENABLED) {
        const response = await client.rpc("admin_list_pending_listings_with_fee");
        data = response.data;
        error = response.error;
      } else {
        // Older production databases do not yet have the admin-only name RPC.
        // Keep their existing review queue usable without exposing seller IDs.
        const response = await client
          .from("listings")
          .select(LISTING_COLUMNS)
          .eq("status", "pending")
          .order("created_at", { ascending: true });
        data = response.data;
        error = response.error;
      }

      if (error) {
        return fail(
          toServiceError(
            error,
            "The approval queue could not be loaded.",
            "Only admins can open the approval queue.",
          ),
        );
      }

      const rows = (data ?? []) as PendingListingRecord[];
      if (rows.length === 0) return ok({ listings: [], photoError: null });

      const { data: categories } = await client.from("categories").select("id, name");
      const categoryNames = new Map<number, string>();
      for (const category of (categories ?? []) as Array<{ id: number; name: string }>) {
        categoryNames.set(category.id, category.name);
      }

      const photosResult = await fetchSignedPhotos(client, rows.map((row) => row.id));
      const { photos, failedListingIds } = photosResult.data;
      const failed = new Set(failedListingIds);

      return ok({
        listings: rows.map((row) => ({
          id: row.id,
          sellerId: row.seller_id,
          sellerName: row.seller_name?.trim() || (PENDING_LISTING_SELLER_NAMES_ENABLED ? "Unknown seller" : "Seller name unavailable"),
          title: row.title,
          description: row.description ?? "",
          type: row.listing_type,
          typeLabel: LISTING_TYPE_LABELS[row.listing_type] ?? row.listing_type,
          price: Number(row.price ?? 0),
          pricePeriod: row.price_period,
          estimatedItemValue: row.estimated_item_value == null ? null : Number(row.estimated_item_value),
          listingFeeAmount: Number(row.listing_fee_amount ?? 0),
          listingFeeBasis: row.listing_fee_basis == null ? null : Number(row.listing_fee_basis),
          listingFeeCurrency: "LKR",
          listingFeeStatus: String(row.listing_fee_status ?? "legacy_exempt"),
          location: row.location,
          condition: row.condition ?? "",
          categoryId: row.category_id,
          categoryName: row.category_id ? (categoryNames.get(row.category_id) ?? "Other") : "Other",
          guaranteeOptions: row.listing_type === "rent"
            ? effectiveRentalGuarantees(row.guarantee_options ?? [], row.guarantee_options_explicit === true)
            : row.guarantee_options ?? [],
          createdAt: row.created_at,
          photos: photos[row.id] ?? [],
          photosFailed: failed.has(row.id),
        })),
        photoError: photosResult.error,
      });
    } catch (error) {
      return fail(toServiceError(error, "The approval queue could not be loaded. Please try again."));
    }
  }

  async function approveListing(listingId: string): Promise<ServiceResult<ModerationDecision>> {
    try {
      const { error } = await client.rpc("admin_approve_listing", { p_listing_id: listingId });
      if (error) return decisionError(error, "The listing could not be approved.");
      return ok("approved");
    } catch (error) {
      return decisionError(error, "The listing could not be approved. Please try again.");
    }
  }

  async function rejectListing(listingId: string, reason: string): Promise<ServiceResult<ModerationDecision>> {
    const trimmed = reason.trim();
    if (trimmed.length === 0) {
      return fail({ code: "validation", message: "Enter the reason for rejecting this listing." });
    }
    if (trimmed.length > MAX_REJECTION_REASON) {
      return fail({
        code: "validation",
        message: `The reason must be ${MAX_REJECTION_REASON} characters or fewer.`,
      });
    }

    try {
      const { error } = await client.rpc("admin_reject_listing", {
        p_listing_id: listingId,
        p_reason: trimmed,
      });
      if (error) return decisionError(error, "The listing could not be rejected.");
      return ok("rejected");
    } catch (error) {
      return decisionError(error, "The listing could not be rejected. Please try again.");
    }
  }

  /** The audit trail of approve/reject decisions. Admin only. */
  async function fetchModerationLog(limit = 25): Promise<ServiceResult<ModerationLogEntry[]>> {
    try {
      const access = await requireAdmin();
      if (access.error) return fail(access.error);

      const { data, error } = await client
        .from("listing_moderation_log")
        .select("id, listing_id, actor_id, previous_status, new_status, reason, created_at")
        .order("created_at", { ascending: false })
        .limit(limit);

      if (error) {
        return fail(
          toServiceError(error, "The audit log could not be loaded.", "Only admins can read the audit log."),
        );
      }

      return ok(
        ((data ?? []) as Array<{
          id: string;
          listing_id: string;
          actor_id: string;
          previous_status: string;
          new_status: string;
          reason: string | null;
          created_at: string;
        }>).map((row) => ({
          id: row.id,
          listingId: row.listing_id,
          actorId: row.actor_id,
          previousStatus: row.previous_status,
          newStatus: row.new_status,
          reason: row.reason,
          createdAt: row.created_at,
        })),
      );
    } catch (error) {
      return fail(toServiceError(error, "The audit log could not be loaded. Please try again."));
    }
  }

  return { fetchPendingListings, approveListing, rejectListing, fetchModerationLog };
}

export type ModerationService = ReturnType<typeof createModerationService>;
