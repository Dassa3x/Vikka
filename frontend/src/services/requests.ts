/**
 * Request service (Minura, Day 1).
 *
 * Every write goes through a security-definer function, so the owner and the
 * request type are derived from the listing on the server and the client can
 * never choose them. Reads use the request_details view, which row-level
 * security limits to the requests a user sent or received.
 *
 * States frozen for Day 1: pending -> accepted | rejected | cancelled.
 * Accepted rentals are NOT confirmed bookings: the server answers with
 * `overlap_protected: false` until the Day 2 transaction adds the overlap
 * check (docs/day1/request-contract.md).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ListingType } from "./listings";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export const REQUEST_STATUSES = ["pending", "accepted", "rejected", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Declined",
  cancelled: "Cancelled",
};

export const MAX_RENTAL_DAYS = 14;
export const MAX_REQUEST_MESSAGE = 1000;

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
  listingPrice: number;
  listingPricePeriod: string | null;
  listingLocation: string;
};

export type RequestActionResult = {
  id: string;
  status: RequestStatus;
  overlapProtected: boolean;
};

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

/** Messages written by the request functions are safe to show as they are. */
function requestError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "22023", "23505", "P0002"].includes(raw?.code ?? "");
  return fail({
    ...service,
    code: known ? (raw?.code === "42501" ? "permission_denied" : raw?.code === "23505" ? "duplicate" : "invalid") : service.code,
    message: known && raw?.message ? raw.message : service.message,
  });
}

type RequestRow = {
  id: string;
  listing_id: string;
  requester_id: string;
  owner_id: string;
  request_type: ListingType;
  status: RequestStatus;
  start_date: string | null;
  end_date: string | null;
  message: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
  listing_title: string;
  listing_price: number | string | null;
  listing_price_period: string | null;
  listing_location: string;
};

const toRecord = (row: RequestRow): RequestRecord => ({
  id: row.id,
  listingId: row.listing_id,
  requesterId: row.requester_id,
  ownerId: row.owner_id,
  requestType: row.request_type,
  status: row.status,
  startDate: row.start_date,
  endDate: row.end_date,
  message: row.message,
  decisionNote: row.decision_note,
  createdAt: row.created_at,
  decidedAt: row.decided_at,
  listingTitle: row.listing_title,
  listingPrice: Number(row.listing_price ?? 0),
  listingPricePeriod: row.listing_price_period,
  listingLocation: row.listing_location,
});

const toActionResult = (value: unknown): RequestActionResult => {
  const row = value as { id: string; status: RequestStatus; overlap_protected?: boolean };
  return { id: row.id, status: row.status, overlapProtected: row.overlap_protected === true };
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

  async function cancelRequest(requestId: string): Promise<ServiceResult<RequestActionResult>> {
    try {
      const { data, error } = await client.rpc("cancel_request", { p_request_id: requestId });
      if (error) return requestError(error, "The request could not be cancelled.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The request could not be cancelled. Please try again.");
    }
  }

  async function fetchRequests(direction: "sent" | "received"): Promise<ServiceResult<RequestRecord[]>> {
    try {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError || !userData.user) {
        return fail({ code: "not_authenticated", message: "Please log in to see your requests." });
      }

      const column = direction === "sent" ? "requester_id" : "owner_id";
      const { data, error } = await client
        .from("request_details")
        .select("*")
        .eq(column, userData.user.id)
        .order("created_at", { ascending: false });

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

  return { submitRequest, respondToRequest, cancelRequest, fetchSentRequests, fetchReceivedRequests };
}

export type RequestsService = ReturnType<typeof createRequestsService>;
