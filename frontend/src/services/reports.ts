/**
 * Listing reports.
 *
 * A signed-in student reports a published listing; an admin resolves or
 * dismisses the report. Every write goes through a security-definer function,
 * so the reporter is the signed-in user and only an admin can close a report.
 * The seller of the listing never sees the reports on it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchSignedPhotos, type ListingPhoto } from "./photos";
import { PHOTO_BUCKET } from "./listings";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export const REPORT_REASONS = [
  { value: "misleading", label: "Misleading description or photos" },
  { value: "prohibited", label: "Prohibited or unsafe item" },
  { value: "duplicate", label: "Duplicate, unavailable or suspicious listing" },
  { value: "other", label: "Something else" },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]["value"];

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  misleading: "Misleading description or photos",
  prohibited: "Prohibited or unsafe item",
  duplicate: "Duplicate, unavailable or suspicious listing",
  other: "Something else",
};

export const ACCOUNT_REPORT_REASONS = [
  { value: "harassment", label: "Harassment or threatening behaviour" },
  { value: "scam", label: "Scam or attempted fraud" },
  { value: "impersonation", label: "Impersonation or false identity" },
  { value: "unsafe", label: "Unsafe conduct" },
  { value: "other", label: "Something else" },
] as const;
export type AccountReportReason = (typeof ACCOUNT_REPORT_REASONS)[number]["value"];

export type ReportStatus = "open" | "resolved" | "dismissed";
export type ReportDecision = "resolved" | "dismissed";
export type ReportFilter = ReportStatus | "all";

export const MAX_REPORT_DETAILS = 1000;
export const MAX_REPORT_NOTE = 1000;
export const MAX_REPORT_MODERATION_REASON = 1000;
export const MAX_REPORT_DELETION_REASON = 1000;

export type ListingReport = {
  id: string;
  listingId: string;
  listingTitle: string;
  listingStatus: string;
  sellerId: string;
  sellerName: string;
  reporterId: string;
  reporterName: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  listingDeleted: boolean;
  deletionReason: string | null;
  photoCleanupComplete: boolean;
};

export type ReportActionResult = { id: string; status: ReportStatus };

export type ListingReportEvidence = {
  listingId: string;
  title: string;
  status: string;
  sellerId: string;
  sellerName: string;
  description: string | null;
  listingType: string | null;
  price: number | null;
  pricePeriod: string | null;
  location: string | null;
  condition: string | null;
  categoryName: string | null;
  createdAt: string | null;
  photoCount: number;
  photos: ListingPhoto[];
  photosFailed: boolean;
  photoError: string | null;
  deleted: boolean;
};

export type ReportModerationResult = {
  listingId: string;
  status: string;
  reason: string | null;
};

export type ReportDeletionResult = {
  listingId: string;
  deleted: true;
  photoCleanupComplete: boolean;
};

type ReportRow = {
  id: string;
  listing_id: string;
  listing_title: string | null;
  listing_status: string | null;
  seller_id: string | null;
  seller_name: string | null;
  reporter_id: string;
  reporter_name: string | null;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_note: string | null;
  listing_deleted: boolean | null;
  deletion_reason: string | null;
  storage_cleanup_complete: boolean | null;
};

/** Messages written by the report functions are safe to show as they are. */
function reportError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "22023", "23505", "P0002"].includes(raw?.code ?? "");
  return fail({
    ...service,
    code: known
      ? raw?.code === "42501"
        ? "permission_denied"
        : raw?.code === "23505"
          ? "duplicate"
          : raw?.code === "P0002"
            ? "not_found"
            : "invalid"
      : service.code,
    message: known ? (raw?.message ?? fallback) : service.code === "unknown" ? fallback : service.message,
  });
}

export function createReportsService(client: SupabaseClient) {
  async function submitReport(
    listingId: string,
    reason: ReportReason | "",
    details?: string,
  ): Promise<ServiceResult<ReportActionResult>> {
    if (!REPORT_REASONS.some((option) => option.value === reason)) {
      return fail({ code: "validation", message: "Choose a reason for the report." });
    }
    const trimmed = (details ?? "").trim();
    if (trimmed.length > MAX_REPORT_DETAILS) {
      return fail({
        code: "validation",
        message: `The description must be ${MAX_REPORT_DETAILS} characters or fewer.`,
      });
    }

    try {
      const { data, error } = await client.rpc("submit_listing_report", {
        p_listing_id: listingId,
        p_reason: reason,
        p_details: trimmed || null,
      });
      if (error) return reportError(error, "The report could not be sent.");
      const row = data as { id: string; status: ReportStatus };
      if (!row || typeof row.id !== "string" || !row.id || !["open", "resolved", "dismissed"].includes(row.status)) throw new Error("Unconfirmed report response");
      return ok({ id: row.id, status: row.status });
    } catch (error) {
      return reportError(error, "The report could not be sent. Please try again.");
    }
  }

  async function submitAccountReport(
    targetUserId: string,
    reason: AccountReportReason | "",
    details?: string,
  ): Promise<ServiceResult<ReportActionResult>> {
    if (!ACCOUNT_REPORT_REASONS.some(option => option.value === reason)) {
      return fail({ code: "validation", message: "Choose a reason for the account report." });
    }
    const trimmed = (details ?? "").trim();
    if (trimmed.length > MAX_REPORT_DETAILS) {
      return fail({ code: "validation", message: `The description must be ${MAX_REPORT_DETAILS} characters or fewer.` });
    }
    try {
      const { data, error } = await client.rpc("submit_account_report", {
        p_target_user_id: targetUserId,
        p_reason: reason,
        p_details: trimmed || null,
      });
      if (error) return reportError(error, "The account report could not be sent.");
      const row = data as { id: string; status: ReportStatus };
      if (!row || typeof row.id !== "string" || !["open", "resolved", "dismissed"].includes(row.status)) throw new Error("Unconfirmed report response");
      return ok({ id: row.id, status: row.status });
    } catch (error) {
      return reportError(error, "The account report could not be sent. Please try again.");
    }
  }

  /** The admin queue. `status` is "open", "resolved", "dismissed" or "all". */
  async function fetchReports(status: ReportFilter = "open"): Promise<ServiceResult<ListingReport[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_listing_reports", { p_status: status });
      if (error) return reportError(error, "The reports could not be loaded.");
      return ok(
        ((data ?? []) as ReportRow[]).map((row) => ({
          id: row.id,
          listingId: row.listing_id,
          listingTitle: row.listing_title ?? "Listing",
          listingStatus: row.listing_status ?? "",
          sellerId: row.seller_id ?? "",
          sellerName: row.seller_name ?? "Unknown",
          reporterId: row.reporter_id,
          reporterName: row.reporter_name ?? "Unknown",
          reason: row.reason,
          details: row.details,
          status: row.status,
          createdAt: row.created_at,
          resolvedAt: row.resolved_at,
          resolvedBy: row.resolved_by,
          resolutionNote: row.resolution_note,
          listingDeleted: row.listing_deleted === true,
          deletionReason: row.deletion_reason ?? null,
          photoCleanupComplete: row.storage_cleanup_complete === true,
        })),
      );
    } catch (error) {
      return reportError(error, "The reports could not be loaded. Please try again.");
    }
  }

  async function resolveReport(
    reportId: string,
    decision: ReportDecision,
    note?: string,
  ): Promise<ServiceResult<ReportActionResult>> {
    const trimmed = (note ?? "").trim();
    if (trimmed.length > MAX_REPORT_NOTE) {
      return fail({ code: "validation", message: `The note must be ${MAX_REPORT_NOTE} characters or fewer.` });
    }

    try {
      const { data, error } = await client.rpc("admin_resolve_listing_report", {
        p_report_id: reportId,
        p_decision: decision,
        p_note: trimmed || null,
      });
      if (error) return reportError(error, "The report could not be closed.");
      const row = data as { id: string; status: ReportStatus };
      if (!row || typeof row.id !== "string" || !row.id || !["resolved", "dismissed"].includes(row.status)) throw new Error("Unconfirmed report response");
      return ok({ id: row.id, status: row.status });
    } catch (error) {
      return reportError(error, "The report could not be closed. Please try again.");
    }
  }

  async function fetchReportEvidence(reportId: string): Promise<ServiceResult<ListingReportEvidence>> {
    try {
      const { data, error } = await client.rpc("admin_get_listing_report_details", { p_report_id: reportId });
      if (error) return reportError(error, "The listing evidence could not be loaded.");
      const row = (Array.isArray(data) ? data[0] : data) as {
        listing_id: string;
        listing_title: string;
        listing_status: string;
        seller_id: string;
        seller_name: string;
        listing_description: string | null;
        listing_type: string | null;
        listing_price: number | string | null;
        listing_price_period: string | null;
        listing_location: string | null;
        listing_condition: string | null;
        category_name: string | null;
        listing_created_at: string | null;
        photo_count: number | string;
        listing_deleted: boolean;
      } | undefined;
      if (!row || typeof row.listing_id !== "string") {
        return fail({ code: "not_found", message: "The listing evidence is no longer available." });
      }

      const photoCount = Math.max(0, Number(row.photo_count ?? 0));
      let photos: ListingPhoto[] = [];
      let photosFailed = false;
      let photoError: string | null = null;
      if (!row.listing_deleted && photoCount > 0) {
        const result = await fetchSignedPhotos(client, [row.listing_id]);
        photos = result.data.photos[row.listing_id] ?? [];
        photosFailed = result.data.failedListingIds.includes(row.listing_id) || photos.length < photoCount;
        photoError = result.error?.message ?? (photosFailed ? "Some listing photos could not be loaded." : null);
      }

      return ok({
        listingId: row.listing_id,
        title: row.listing_title,
        status: row.listing_status,
        sellerId: row.seller_id,
        sellerName: row.seller_name,
        description: row.listing_description,
        listingType: row.listing_type,
        price: row.listing_price == null ? null : Number(row.listing_price),
        pricePeriod: row.listing_price_period,
        location: row.listing_location,
        condition: row.listing_condition,
        categoryName: row.category_name,
        createdAt: row.listing_created_at,
        photoCount,
        photos,
        photosFailed,
        photoError,
        deleted: row.listing_deleted === true,
      });
    } catch (error) {
      return reportError(error, "The listing evidence could not be loaded. Please try again.");
    }
  }

  async function returnListingForEdits(
    reportId: string,
    reason: string,
  ): Promise<ServiceResult<ReportModerationResult>> {
    const trimmed = reason.trim();
    if (!trimmed) return fail({ code: "validation", message: "Enter what the seller needs to correct." });
    if (trimmed.length > MAX_REPORT_MODERATION_REASON) {
      return fail({ code: "validation", message: `The correction reason must be ${MAX_REPORT_MODERATION_REASON} characters or fewer.` });
    }

    try {
      const { data, error } = await client.rpc("admin_return_reported_listing_for_edits", {
        p_report_id: reportId,
        p_reason: trimmed,
      });
      if (error) return reportError(error, "The listing could not be returned for correction.");
      const row = data as { listing_id?: string; listing_status?: string; rejection_reason?: string | null };
      if (!row || typeof row.listing_id !== "string" || typeof row.listing_status !== "string") {
        throw new Error("Unconfirmed correction response");
      }
      return ok({ listingId: row.listing_id, status: row.listing_status, reason: row.rejection_reason ?? null });
    } catch (error) {
      return reportError(error, "The listing could not be returned for correction. Please try again.");
    }
  }

  async function finishListingPhotoCleanup(listingId: string, paths: string[]): Promise<boolean> {
    for (let index = 0; index < paths.length; index += 100) {
      try {
        const { error: storageError } = await client.storage
          .from(PHOTO_BUCKET)
          .remove(paths.slice(index, index + 100));
        if (storageError) return false;
      } catch {
        return false;
      }
    }

    try {
      const { error } = await client.rpc("admin_complete_listing_deletion_cleanup", {
        p_listing_id: listingId,
      });
      return !error;
    } catch {
      return false;
    }
  }

  function readPhotoPaths(value: unknown): string[] | null {
    if (!Array.isArray(value) || value.some((path) => typeof path !== "string" || path.length === 0)) return null;
    return value as string[];
  }

  async function deleteReportedListing(
    reportId: string,
    reason: string,
  ): Promise<ServiceResult<ReportDeletionResult>> {
    const trimmed = reason.trim();
    if (!trimmed) {
      return fail({ code: "validation", message: "Enter a reason for permanently deleting this listing." });
    }
    if (trimmed.length > MAX_REPORT_DELETION_REASON) {
      return fail({ code: "validation", message: `The deletion reason must be ${MAX_REPORT_DELETION_REASON} characters or fewer.` });
    }

    try {
      const { data, error } = await client.rpc("admin_delete_reported_listing", {
        p_report_id: reportId,
        p_reason: trimmed,
      });
      if (error) return reportError(error, "The listing could not be permanently deleted.");
      const row = data as {
        listing_id?: string;
        deleted?: boolean;
        photo_storage_paths?: unknown;
        storage_cleanup_complete?: boolean;
      };
      const paths = readPhotoPaths(row?.photo_storage_paths);
      if (!row || typeof row.listing_id !== "string" || row.deleted !== true
        || typeof row.storage_cleanup_complete !== "boolean" || !paths) {
        throw new Error("Unconfirmed permanent deletion response");
      }

      const photoCleanupComplete = row.storage_cleanup_complete
        || await finishListingPhotoCleanup(row.listing_id, paths);
      return ok({ listingId: row.listing_id, deleted: true, photoCleanupComplete });
    } catch (error) {
      return reportError(error, "The listing deletion could not be confirmed. Please try again.");
    }
  }

  async function retryReportedListingPhotoCleanup(reportId: string): Promise<ServiceResult<ReportDeletionResult>> {
    try {
      const { data, error } = await client.rpc("admin_get_listing_deletion_cleanup", {
        p_report_id: reportId,
      });
      if (error) return reportError(error, "The deleted listing's photo cleanup could not be loaded.");
      const row = data as {
        listing_id?: string;
        photo_storage_paths?: unknown;
        storage_cleanup_complete?: boolean;
      };
      const paths = readPhotoPaths(row?.photo_storage_paths);
      if (!row || typeof row.listing_id !== "string"
        || typeof row.storage_cleanup_complete !== "boolean" || !paths) {
        throw new Error("Unconfirmed photo-cleanup response");
      }

      const photoCleanupComplete = row.storage_cleanup_complete
        || await finishListingPhotoCleanup(row.listing_id, paths);
      return ok({ listingId: row.listing_id, deleted: true, photoCleanupComplete });
    } catch (error) {
      return reportError(error, "The deleted listing's photo cleanup could not be retried. Please try again.");
    }
  }

  return {
    submitReport,
    submitAccountReport,
    fetchReports,
    resolveReport,
    fetchReportEvidence,
    returnListingForEdits,
    deleteReportedListing,
    retryReportedListingPhotoCleanup,
  };
}

export type ReportsService = ReturnType<typeof createReportsService>;
