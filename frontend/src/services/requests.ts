/**
 * Request service.
 *
 * Every write goes through a security-definer function, so the owner and the
 * request type are derived from the listing on the server and the client can
 * never choose them. Reads use `list_my_requests`, which returns only the
 * caller's own requests and hides the other participant's name until the
 * request is accepted.
 *
 * Lifecycle (migration 20261203102000_request_lifecycle.sql):
 *
 *   pending     -> accepted | rejected | cancelled
 *   accepted    -> handed_over (rent) | completed (sale, exchange, donate) | cancelled
 *   handed_over -> completed
 *
 * An accepted rental is a confirmed booking: the server refuses overlapping
 * dates, also when two owners' clicks arrive at the same moment.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ListingType } from "./listings";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export const REQUEST_STATUSES = [
  "pending",
  "accepted",
  "rejected",
  "cancelled",
  "handed_over",
  "completed",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Declined",
  cancelled: "Cancelled",
  handed_over: "Handed over",
  completed: "Completed",
};

export const MAX_RENTAL_DAYS = 14;
export const MAX_REQUEST_MESSAGE = 1000;
export const MAX_CANCELLATION_REASON = 1000;

/** The listing terms as they were when the request was sent or accepted. */
export type RequestTerms = {
  title?: string;
  listing_type?: ListingType;
  price?: number | null;
  price_period?: string | null;
  location?: string | null;
  guarantee_options?: string[];
  description?: string;
  condition?: string;
  start_date?: string | null;
  end_date?: string | null;
  rental_days?: number | null;
  agreed_price?: number | null;
  accepted_at?: string;
};

export type RequestRecord = {
  id: string;
  listingId: string;
  requesterId: string;
  ownerId: string;
  requestType: ListingType;
  status: RequestStatus;
  startDate: string | null;
  endDate: string | null;
  message: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  listingTitle: string;
  listingStatus: string;
  listingPrice: number | null;
  listingPricePeriod: string | null;
  listingLocation: string;
  agreedTerms: RequestTerms | null;
  agreedPrice: number | null;
  rentalDays: number | null;
  ownerHandoverConfirmedAt: string | null;
  requesterHandoverConfirmedAt: string | null;
  ownerReturnConfirmedAt: string | null;
  requesterReturnConfirmedAt: string | null;
  handedOverAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancellationReason: string | null;
  /** Null until the request is accepted. */
  requesterName: string | null;
  /** Null until the request is accepted. */
  ownerName: string | null;
  /** A handed-over rental whose return day has passed. Derived on the server. */
  isOverdue: boolean;
  daysOverdue: number | null;
};

export type RequestActionResult = {
  id: string;
  status: RequestStatus;
  overlapProtected: boolean;
  agreedPrice: number | null;
  rentalDays: number | null;
  /** "pending_confirmation" until the cancellation rules are confirmed. */
  cancellationPolicy: string | null;
};

export type RequestContact = {
  available: boolean;
  participant: "owner" | "requester";
  fullName: string;
  email: string;
};

export type BookedRange = { startDate: string; endDate: string };

export type SubmitRequestInput = {
  startDate?: string | null;
  endDate?: string | null;
  message?: string;
};

const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());

const dayCount = (start: string, end: string): number =>
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);

/**
 * Immediate feedback for rental dates. The database repeats every check; this
 * only saves a round trip.
 */
export function validateRentalDates(start: string, end: string): string | null {
  if (!start || !end) return "Choose a pickup date and a return date.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    return "Enter the dates in YYYY-MM-DD format.";
  }
  if (end <= start) return "The return date must be after the pickup date.";
  if (start < today()) return "The pickup date cannot be in the past.";
  if (dayCount(start, end) > MAX_RENTAL_DAYS) return `Rentals are limited to ${MAX_RENTAL_DAYS} days.`;
  return null;
}

/**
 * True when [start, end] shares a day with a booked range. The return day of a
 * booking is part of the booking, like the exclusion constraint on the server.
 */
export function overlapsBookedRange(
  start: string,
  end: string,
  ranges: BookedRange[],
): BookedRange | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  return ranges.find((range) => start <= range.endDate && end >= range.startDate) ?? null;
}

/** Messages written by the request functions are safe to show as they are. */
function requestError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "22023", "23505", "P0002", "23514"].includes(raw?.code ?? "");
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
    // An error the request functions did not write may hold database text, so
    // the plain fallback is shown instead.
    message: known ? (raw?.message ?? fallback) : service.code === "unknown" ? fallback : service.message,
  });
}

type RequestRow = {
  id: string;
  listing_id: string;
  requester_id: string;
  owner_id: string;
  listing_title: string | null;
  listing_status: string | null;
  listing_price: number | string | null;
  listing_price_period: string | null;
  listing_location: string | null;
  request_type: ListingType;
  status: RequestStatus;
  start_date: string | null;
  end_date: string | null;
  message: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
  agreed_terms: Record<string, unknown> | null;
  agreed_price: number | string | null;
  rental_days: number | null;
  owner_handover_confirmed_at: string | null;
  requester_handover_confirmed_at: string | null;
  owner_return_confirmed_at: string | null;
  requester_return_confirmed_at: string | null;
  handed_over_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  requester_name: string | null;
  owner_name: string | null;
  is_overdue?: boolean | null;
  days_overdue?: number | null;
};

const numberOrNull = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined || value === "" ? null : Number(value);

/** A date column is "2026-12-06"; keep the date part if a client ever sends a timestamp. */
const dateOnly = (value: string | null): string | null =>
  value && /^\d{4}-\d{2}-\d{2}T/.test(value) ? value.slice(0, 10) : (value ?? null);

const toTerms = (value: Record<string, unknown> | null): RequestTerms | null =>
  value && Object.keys(value).length > 0 ? (value as RequestTerms) : null;

const toRecord = (row: RequestRow): RequestRecord => ({
  id: row.id,
  listingId: row.listing_id,
  requesterId: row.requester_id,
  ownerId: row.owner_id,
  requestType: row.request_type,
  status: row.status,
  startDate: dateOnly(row.start_date),
  endDate: dateOnly(row.end_date),
  message: row.message,
  decisionNote: row.decision_note,
  createdAt: row.created_at,
  decidedAt: row.decided_at,
  listingTitle: row.listing_title ?? "Listing",
  listingStatus: row.listing_status ?? "",
  listingPrice: numberOrNull(row.listing_price),
  listingPricePeriod: row.listing_price_period,
  listingLocation: row.listing_location ?? "",
  agreedTerms: toTerms(row.agreed_terms),
  agreedPrice: numberOrNull(row.agreed_price),
  rentalDays: row.rental_days,
  ownerHandoverConfirmedAt: row.owner_handover_confirmed_at,
  requesterHandoverConfirmedAt: row.requester_handover_confirmed_at,
  ownerReturnConfirmedAt: row.owner_return_confirmed_at,
  requesterReturnConfirmedAt: row.requester_return_confirmed_at,
  handedOverAt: row.handed_over_at,
  completedAt: row.completed_at,
  cancelledAt: row.cancelled_at,
  cancelledBy: row.cancelled_by,
  cancellationReason: row.cancellation_reason,
  requesterName: row.requester_name,
  ownerName: row.owner_name,
  isOverdue: row.is_overdue === true,
  daysOverdue: row.days_overdue ?? null,
});

const toActionResult = (value: unknown): RequestActionResult => {
  const row = value as {
    id: string;
    status: RequestStatus;
    overlap_protected?: boolean;
    agreed_price?: number | string | null;
    rental_days?: number | null;
    cancellation_policy?: string | null;
  };
  return {
    id: row.id,
    status: row.status,
    overlapProtected: row.overlap_protected === true,
    agreedPrice: numberOrNull(row.agreed_price),
    rentalDays: row.rental_days ?? null,
    cancellationPolicy: row.cancellation_policy ?? null,
  };
};

export function createRequestsService(client: SupabaseClient) {
  async function submitRequest(
    listingId: string,
    input: SubmitRequestInput = {},
  ): Promise<ServiceResult<RequestActionResult>> {
    const message = (input.message ?? "").trim();
    if (message.length > MAX_REQUEST_MESSAGE) {
      return fail({
        code: "validation",
        message: `The message must be ${MAX_REQUEST_MESSAGE} characters or fewer.`,
      });
    }

    try {
      const { data, error } = await client.rpc("submit_request", {
        p_listing_id: listingId,
        p_start_date: input.startDate || null,
        p_end_date: input.endDate || null,
        p_message: message || null,
      });
      if (error) return requestError(error, "The request could not be sent.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The request could not be sent. Please try again.");
    }
  }

  /** Owner-only decision. `decision` is "accepted" or "rejected". */
  async function respondToRequest(
    requestId: string,
    decision: "accepted" | "rejected",
    note?: string,
  ): Promise<ServiceResult<RequestActionResult>> {
    try {
      const { data, error } = await client.rpc("respond_to_request", {
        p_request_id: requestId,
        p_decision: decision,
        p_note: (note ?? "").trim() || null,
      });
      if (error) return requestError(error, "The request could not be updated.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The request could not be updated. Please try again.");
    }
  }

  /**
   * The requester may cancel a pending or accepted request, the owner an
   * accepted one, both only before the handover is confirmed.
   */
  async function cancelRequest(requestId: string, reason?: string): Promise<ServiceResult<RequestActionResult>> {
    const trimmed = (reason ?? "").trim();
    if (trimmed.length > MAX_CANCELLATION_REASON) {
      return fail({
        code: "validation",
        message: `The reason must be ${MAX_CANCELLATION_REASON} characters or fewer.`,
      });
    }

    try {
      const { data, error } = await client.rpc("cancel_request", {
        p_request_id: requestId,
        p_reason: trimmed || null,
      });
      if (error) return requestError(error, "The request could not be cancelled.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The request could not be cancelled. Please try again.");
    }
  }

  /** Records this participant's confirmation; the status changes when both have confirmed. */
  async function confirmHandover(requestId: string): Promise<ServiceResult<RequestActionResult>> {
    try {
      const { data, error } = await client.rpc("confirm_handover", { p_request_id: requestId });
      if (error) return requestError(error, "The handover could not be confirmed.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The handover could not be confirmed. Please try again.");
    }
  }

  /** Rentals only, after the handover. */
  async function confirmReturn(requestId: string): Promise<ServiceResult<RequestActionResult>> {
    try {
      const { data, error } = await client.rpc("confirm_return", { p_request_id: requestId });
      if (error) return requestError(error, "The return could not be confirmed.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The return could not be confirmed. Please try again.");
    }
  }

  /** The other participant's name and account email; refused before acceptance. */
  async function fetchContactDetails(requestId: string): Promise<ServiceResult<RequestContact>> {
    try {
      const { data, error } = await client.rpc("request_contact_details", { p_request_id: requestId });
      if (error) return requestError(error, "The contact details could not be loaded.");
      const row = data as {
        available?: boolean;
        participant?: "owner" | "requester";
        full_name?: string;
        email?: string;
      };
      return ok({
        available: row.available === true,
        participant: row.participant === "owner" ? "owner" : "requester",
        fullName: row.full_name ?? "",
        email: row.email ?? "",
      });
    } catch (error) {
      return requestError(error, "The contact details could not be loaded. Please try again.");
    }
  }

  /** Dates that are already booked on a listing. Dates only, no personal data. */
  async function fetchBookedRanges(listingId: string): Promise<ServiceResult<BookedRange[]>> {
    try {
      const { data, error } = await client.rpc("listing_booked_ranges", { p_listing_id: listingId });
      if (error) return requestError(error, "The booked dates could not be loaded.");
      const rows = (data ?? []) as Array<{ start_date: string; end_date: string }>;
      return ok(
        rows.map((row) => ({ startDate: dateOnly(row.start_date) ?? "", endDate: dateOnly(row.end_date) ?? "" })),
      );
    } catch (error) {
      return requestError(error, "The booked dates could not be loaded. Please try again.");
    }
  }

  async function fetchRequests(
    direction: "sent" | "received" | "all",
  ): Promise<ServiceResult<RequestRecord[]>> {
    try {
      const { data, error } = await client.rpc("list_my_requests", { p_direction: direction });
      if (error) {
        return fail(
          toServiceError(error, "Your requests could not be loaded.", "Please log in to see your requests."),
        );
      }
      return ok(((data ?? []) as RequestRow[]).map(toRecord));
    } catch (error) {
      return fail(toServiceError(error, "Your requests could not be loaded. Please try again."));
    }
  }

  const fetchSentRequests = () => fetchRequests("sent");
  const fetchReceivedRequests = () => fetchRequests("received");
  const fetchAllRequests = () => fetchRequests("all");

  return {
    submitRequest,
    respondToRequest,
    cancelRequest,
    confirmHandover,
    confirmReturn,
    fetchContactDetails,
    fetchBookedRanges,
    fetchSentRequests,
    fetchReceivedRequests,
    fetchAllRequests,
  };
}

export type RequestsService = ReturnType<typeof createRequestsService>;
