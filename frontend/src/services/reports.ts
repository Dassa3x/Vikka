/**
 * Listing reports.
 *
 * A signed-in student reports a published listing; an admin resolves or
 * dismisses the report. Every write goes through a security-definer function,
 * so the reporter is the signed-in user and only an admin can close a report.
 * The seller of the listing never sees the reports on it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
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

export type ReportStatus = "open" | "resolved" | "dismissed";
export type ReportDecision = "resolved" | "dismissed";
export type ReportFilter = ReportStatus | "all";

export const MAX_REPORT_DETAILS = 1000;
export const MAX_REPORT_NOTE = 1000;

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
};

export type ReportActionResult = { id: string; status: ReportStatus };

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
      if (!row || typeof row.id !== "string" || !row.id || !["open", "resolved", "dismissed"].includes(row.status)) throw new Error("Unconfirmed report response");
      return ok({ id: row.id, status: row.status });
    } catch (error) {
      return reportError(error, "The report could not be closed. Please try again.");
    }
  }

  return { submitReport, fetchReports, resolveReport };
}

export type ReportsService = ReturnType<typeof createReportsService>;
