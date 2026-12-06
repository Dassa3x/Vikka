import type { RentalAgreement } from "../lib/rental-agreement";
/**
 * Request service.
 *
 * Every write goes through a security-definer function, so the owner and the
 * request type are derived from the listing on the server and the client can
 * never choose them. Reads use `list_my_requests`, which returns only the
 * caller's own requests and hides the other participant's name until the
 * request is accepted.
 *
 * Lifecycle (migrations 20261203102000_request_lifecycle.sql and
 * 20261203130000_cancellation_window_and_return_order.sql):
 *
 *   pending     -> accepted | rejected | cancelled
 *   accepted    -> handed_over (rent) | completed (sale, exchange, donate) | cancelled
 *   handed_over -> completed
 *
 * An accepted rental is a confirmed booking: the server refuses overlapping
 * dates, also when two owners' clicks arrive at the same moment. Cancellation
 * closes 24 hours after acceptance, or at the first handover confirmation,
 * whichever comes first. For a rental the customer reports the return first;
 * the owner confirms receipt only after checking the item.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ListingType } from "./listings";
import {
  sendMarketplaceRequestEmail,
  type MarketplaceEmailDelivery,
  type MarketplaceRequestEmailEvent,
} from "./marketplace-emails";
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
export const MAX_ISSUE_REASON = 1000;
export const MAX_ISSUE_DESCRIPTION = 2000;

/**
 * The cancellation rule the server enforces (migration
 * 20261203130000_cancellation_window_and_return_order.sql): a pending
 * request can be withdrawn by the requester at any time; an accepted request
 * can be cancelled by either participant only inside the 24-hour window that
 * starts at acceptance; the first handover confirmation by either participant
 * closes cancellation for good.
 */
export const CANCELLATION_POLICY_24H = "24h_from_acceptance_before_handover";
export const CANCELLATION_WINDOW_MS = 24 * 60 * 60 * 1000;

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
  rentalAgreement?: RentalAgreement | null;
  selectedGuarantee?: string | null;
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
  /**
   * The cancellation rule in force, currently
   * "24h_from_acceptance_before_handover" (CANCELLATION_POLICY_24H).
   */
  cancellationPolicy: string | null;
  /** Result of the optional customer-facing request/cancellation email. */
  emailDelivery?: MarketplaceEmailDelivery;
};

export type RequestEmailNotifier = (
  requestId: string,
  eventType: MarketplaceRequestEmailEvent,
) => Promise<MarketplaceEmailDelivery>;

export type RequestContact = {
  available: boolean;
  participant: "owner" | "requester";
  fullName: string;
  email: string;
  /** Normalised +94 form, or null when the participant never saved one. */
  phoneNumber: string | null;
  /** The number is format-validated only; no surface may imply it was verified. */
  phoneVerified: boolean;
  /** The handover place chosen by the listing owner, when one was saved. */
  pickupLocation: string | null;
};

export const REQUEST_ISSUE_STATUSES = ["open", "resolved", "dismissed"] as const;
export type RequestIssueStatus = (typeof REQUEST_ISSUE_STATUSES)[number];

export const REQUEST_ISSUE_TYPES = ["not_received", "condition_or_damage", "return_dispute", "guarantee", "communication", "other"] as const;
export type RequestIssueType = (typeof REQUEST_ISSUE_TYPES)[number];
export const REQUEST_ISSUE_TYPE_LABELS: Record<RequestIssueType, string> = {
  not_received: "Item not received",
  condition_or_damage: "Condition or damage",
  return_dispute: "Return dispute",
  guarantee: "Guarantee or agreement",
  communication: "Communication problem",
  other: "Other transaction issue",
};

export const REQUEST_ISSUE_STATUS_LABELS: Record<RequestIssueStatus, string> = {
  open: "Open",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

/** One participant's report of a transaction problem on a request. */
export type RequestIssue = {
  id: string;
  requestId: string;
  listingTitle: string;
  requestType: ListingType;
  requestStatus: RequestStatus;
  reporterRole: "requester" | "owner";
  issueType: RequestIssueType;
  reason: string;
  description: string | null;
  status: RequestIssueStatus;
  reportedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
};

/** The same report as the admin queue sees it, with both participant names. */
export type AdminRequestIssue = RequestIssue & {
  reporterId: string;
  reporterName: string | null;
  otherParticipantId: string;
  otherParticipantName: string | null;
  resolvedBy: string | null;
};

export type AdminIssueStatement = {
  id: string;
  reporterId: string;
  reporterName: string;
  reporterRole: "requester" | "owner";
  issueType: RequestIssueType;
  reason: string;
  description: string | null;
  status: RequestIssueStatus;
  reportedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
};

export type AdminRequestIssueContext = {
  issueId: string;
  issueType: RequestIssueType;
  request: {
    id: string;
    listingId: string;
    listingTitle: string;
    requestType: ListingType;
    status: RequestStatus;
    startDate: string | null;
    endDate: string | null;
    createdAt: string;
    updatedAt: string;
    decidedAt: string | null;
    handedOverAt: string | null;
    completedAt: string | null;
    cancelledAt: string | null;
    cancelledBy: string | null;
    cancellationReason: string | null;
    decisionNote: string | null;
    message: string | null;
    selectedGuarantee: string | null;
    agreedPrice: number | null;
    rentalDays: number | null;
    listingSnapshot: Record<string, unknown>;
    agreedTerms: Record<string, unknown>;
    ownerHandoverConfirmedAt: string | null;
    requesterHandoverConfirmedAt: string | null;
    ownerReturnConfirmedAt: string | null;
    requesterReturnConfirmedAt: string | null;
    requesterName: string;
    ownerName: string;
  };
  statements: AdminIssueStatement[];
};

export type BookedRange = { startDate: string; endDate: string };

export type SubmitRequestInput = {
  startDate?: string | null;
  endDate?: string | null;
  message?: string;
  agreementAccepted?: boolean;
  agreementVersion?: string | null;
  agreementDetails?: Pick<RentalAgreement, "item" | "pickup_date" | "return_date" | "guarantee" | "daily_price" | "total"> | null;
  selectedGuarantee?: string | null;
};

const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());

/**
 * The number of rental days between two dates: the return date minus the
 * pickup date, exactly like the server computes it (`end_date - start_date`).
 * A pickup on the 5th with a return on the 7th is 2 days.
 */
export const rentalDayCount = (start: string, end: string): number =>
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);

const dayCount = rentalDayCount;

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

/**
 * The instant the 24-hour cancellation window of an accepted request closes,
 * as an ISO string, or null when the request has no acceptance time. The
 * server computes the same instant from decided_at; the browser clock is only
 * used for the local "can I still cancel?" hint, never for a decision.
 */
export function cancellationDeadlineIso(decidedAt: string | null): string | null {
  if (!decidedAt) return null;
  const accepted = Date.parse(decidedAt);
  if (Number.isNaN(accepted)) return null;
  return new Date(accepted + CANCELLATION_WINDOW_MS).toISOString();
}

/** Formats an instant in Sri Lanka time, the zone every deadline uses. */
export function formatColomboDateTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

/**
 * Mirrors the server's cancel_request rules so the UI can hide buttons the
 * server would refuse. The server stays the authority: a stale or missing
 * timestamp only changes what is shown, never what is allowed.
 *
 *   pending     -> the requester only, at any time (the owner answers instead)
 *   accepted    -> either participant, while now < decided_at + 24h
 *   handed_over -> nobody: the first handover confirmation closed it
 *   anything else (rejected, cancelled, completed) -> nobody
 */
export function canCancelRequest(
  request: Pick<
    RequestRecord,
    "status" | "decidedAt" | "ownerHandoverConfirmedAt" | "requesterHandoverConfirmedAt"
  >,
  viewerIsRequester: boolean,
  nowMs: number = Date.now(),
): boolean {
  // Option A: the first handover confirmation by either participant stops
  // cancellation for good, whatever the status says.
  if (request.ownerHandoverConfirmedAt !== null || request.requesterHandoverConfirmedAt !== null) {
    return false;
  }
  if (request.status === "pending") return viewerIsRequester;
  if (request.status !== "accepted") return false;
  const deadline = cancellationDeadlineIso(request.decidedAt);
  if (!deadline) return false;
  return nowMs < Date.parse(deadline);
}

/** True while an accepted request is inside its cancellation window. */
export function isWithinCancellationWindow(
  request: Pick<RequestRecord, "status" | "decidedAt">,
  nowMs: number = Date.now(),
): boolean {
  if (request.status !== "accepted") return false;
  const deadline = cancellationDeadlineIso(request.decidedAt);
  return deadline !== null && nowMs < Date.parse(deadline);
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
  listing_snapshot?: { selected_guarantee?: string | null; rental_agreement?: RentalAgreement };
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

type IssueRow = {
  id: string;
  request_id: string;
  listing_title: string | null;
  request_type: ListingType;
  request_status: RequestStatus;
  reporter_role: "requester" | "owner";
  issue_type?: RequestIssueType;
  reason: string;
  description: string | null;
  status: RequestIssueStatus;
  reported_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
};

const toIssue = (row: IssueRow): RequestIssue => ({
  id: row.id,
  requestId: row.request_id,
  listingTitle: row.listing_title ?? "Listing",
  requestType: row.request_type,
  requestStatus: row.request_status,
  reporterRole: row.reporter_role === "owner" ? "owner" : "requester",
  issueType: REQUEST_ISSUE_TYPES.includes(row.issue_type ?? "other") ? (row.issue_type ?? "other") as RequestIssueType : "other",
  reason: row.reason,
  description: row.description,
  status: row.status,
  reportedAt: row.reported_at,
  resolvedAt: row.resolved_at,
  resolutionNote: row.resolution_note,
});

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
  rentalAgreement: (row.agreed_terms?.rental_agreement as RentalAgreement | undefined) ?? row.listing_snapshot?.rental_agreement ?? null,
  selectedGuarantee: row.listing_snapshot?.selected_guarantee ?? null,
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
  if (!row || typeof row.id !== "string" || !row.id || !Object.prototype.hasOwnProperty.call(REQUEST_STATUS_LABELS, row.status)) throw new Error("Unconfirmed request response");
  return {
    id: row.id,
    status: row.status,
    overlapProtected: row.overlap_protected === true,
    agreedPrice: numberOrNull(row.agreed_price),
    rentalDays: row.rental_days ?? null,
    cancellationPolicy: row.cancellation_policy ?? null,
  };
};

export function createRequestsService(client: SupabaseClient, emailNotifier?: RequestEmailNotifier) {
  async function sendEmailAfterAction(
    requestId: string,
    eventType: MarketplaceRequestEmailEvent,
  ): Promise<MarketplaceEmailDelivery | undefined> {
    try {
      if (emailNotifier) return await emailNotifier(requestId, eventType);
      // Lightweight service fakes used by callers/tests may only implement RPC.
      // The real Supabase client always has functions.invoke.
      if (typeof client.functions?.invoke !== "function") return undefined;
      return await sendMarketplaceRequestEmail(client, requestId, eventType);
    } catch {
      // Email is supplementary; a committed request/cancellation must remain
      // successful and visible in the dashboard even if notification fails.
      return { status: "failed" };
    }
  }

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
        p_selected_guarantee: input.selectedGuarantee?.trim() || null,
        p_agreement_accepted: input.agreementAccepted === true,
        p_agreement_version: input.agreementVersion ?? null,
        p_agreement_details: input.agreementDetails ?? null,
      });
      if (error) return requestError(error, "The request could not be sent.");
      const action = toActionResult(data);
      const emailDelivery = await sendEmailAfterAction(action.id, "request_submitted");
      return ok(emailDelivery ? { ...action, emailDelivery } : action);
    } catch (error) {
      return requestError(error, "The request could not be sent. Please try again.");
    }
  }

  /** Owner-only decision. `decision` is "accepted" or "rejected". */
  async function respondToRequest(
    requestId: string,
    decision: "accepted" | "rejected",
    note?: string,
    acceptAgreement = false,
  ): Promise<ServiceResult<RequestActionResult>> {
    try {
      const { data, error } = await client.rpc("respond_to_request", {
        p_request_id: requestId,
        p_decision: decision,
        p_note: (note ?? "").trim() || null,
        p_accept_agreement: acceptAgreement,
      });
      if (error) return requestError(error, "The request could not be updated.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The request could not be updated. Please try again.");
    }
  }

  /**
   * Cancels a request. The requester may withdraw a pending request at any
   * time; an accepted request can be cancelled by either participant only
   * inside the 24-hour window that starts at acceptance; after the first
   * handover confirmation the server refuses with a clear message.
   */
  async function retryRequestEmail(
    requestId: string,
    eventType: MarketplaceRequestEmailEvent,
  ): Promise<ServiceResult<MarketplaceEmailDelivery>> {
    const emailDelivery = await sendEmailAfterAction(requestId, eventType);
    if (!emailDelivery) {
      return fail({ code: "unavailable", message: "Marketplace email delivery is unavailable." });
    }
    return ok(emailDelivery);
  }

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
      const action = toActionResult(data);
      const emailDelivery = await sendEmailAfterAction(action.id, "request_cancelled");
      return ok(emailDelivery ? { ...action, emailDelivery } : action);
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

  /**
   * Rentals only, after the handover. The agreed order: the customer reports
   * the return first ("I returned the item"); the owner confirms receipt only
   * after checking the item, and only when no issue is open on the request.
   * The rental is completed when both have confirmed.
   */
  async function confirmReturn(requestId: string): Promise<ServiceResult<RequestActionResult>> {
    try {
      const { data, error } = await client.rpc("confirm_return", { p_request_id: requestId });
      if (error) return requestError(error, "The return could not be confirmed.");
      return ok(toActionResult(data));
    } catch (error) {
      return requestError(error, "The return could not be confirmed. Please try again.");
    }
  }

  /**
   * The other participant's full name, account email, contact phone (when
   * saved; never verified) and the listing pickup location. Available only after
   * acceptance; refused for pending, cancelled and declined
   * requests with a clear message.
   */
  async function fetchContactDetails(requestId: string): Promise<ServiceResult<RequestContact>> {
    try {
      const { data, error } = await client.rpc("request_contact_details", { p_request_id: requestId });
      if (error) return requestError(error, "The contact details could not be loaded.");
      const row = data as {
        available?: boolean;
        participant?: "owner" | "requester";
        full_name?: string;
        email?: string;
        phone_number?: string | null;
        phone_verified?: boolean;
        pickup_location?: string | null;
      };
      return ok({
        available: row.available === true,
        participant: row.participant === "owner" ? "owner" : "requester",
        fullName: row.full_name ?? "",
        email: row.email ?? "",
        phoneNumber: row.phone_number ?? null,
        phoneVerified: row.phone_verified === true,
        pickupLocation: row.pickup_location ?? null,
      });
    } catch (error) {
      return requestError(error, "The contact details could not be loaded. Please try again.");
    }
  }

  /**
   * Reports a transaction problem on a handed-over or completed request.
   * Reporting never changes the request status and never releases the
   * booking; an admin reviews it and the other participant sees the report
   * on the request. One open report per participant per request.
   */
  async function reportRequestIssue(
    requestId: string,
    reason: string,
    description?: string,
    issueType: RequestIssueType = "other",
  ): Promise<ServiceResult<{ id: string; requestId: string; status: RequestIssueStatus; reportedAt: string }>> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > MAX_ISSUE_REASON) {
      return fail({
        code: "validation",
        message: `Describe the issue in 3 to ${MAX_ISSUE_REASON} characters.`,
      });
    }
    const trimmedDescription = (description ?? "").trim();
    if (trimmedDescription.length > MAX_ISSUE_DESCRIPTION) {
      return fail({
        code: "validation",
        message: `The description must be ${MAX_ISSUE_DESCRIPTION} characters or fewer.`,
      });
    }
    if (!REQUEST_ISSUE_TYPES.includes(issueType)) {
      return fail({ code: "validation", message: "Choose a transaction issue type." });
    }

    try {
      const { data, error } = await client.rpc("report_request_issue", {
        p_request_id: requestId,
        p_reason: trimmedReason,
        p_description: trimmedDescription || null,
        p_issue_type: issueType,
      });
      if (error) return requestError(error, "The issue could not be reported.");
      const row = data as { id: string; request_id: string; status: RequestIssueStatus; reported_at: string };
      return ok({ id: row.id, requestId: row.request_id, status: row.status, reportedAt: row.reported_at });
    } catch (error) {
      return requestError(error, "The issue could not be reported. Please try again.");
    }
  }

  /** The caller's own issue reports on the requests they took part in. */
  async function fetchMyRequestIssues(): Promise<ServiceResult<RequestIssue[]>> {
    try {
      const { data, error } = await client.rpc("my_request_issues");
      if (error) return requestError(error, "Your issue reports could not be loaded.");
      return ok(((data ?? []) as IssueRow[]).map(toIssue));
    } catch (error) {
      return requestError(error, "Your issue reports could not be loaded. Please try again.");
    }
  }

  /** The admin queue. `status` is "open", "resolved", "dismissed" or "all". */
  async function fetchAdminRequestIssues(
    status: RequestIssueStatus | "all" = "open",
  ): Promise<ServiceResult<AdminRequestIssue[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_request_issues_dashboard", { p_status: status });
      if (error) return requestError(error, "The issue queue could not be loaded.");
      return ok(
        ((data ?? []) as Array<IssueRow & {
          reporter_id: string;
          reporter_name: string | null;
          other_participant_id: string;
          other_participant_name: string | null;
          resolved_by: string | null;
        }>).map((row) => ({
          ...toIssue(row),
          reporterId: row.reporter_id,
          reporterName: row.reporter_name,
          otherParticipantId: row.other_participant_id,
          otherParticipantName: row.other_participant_name,
          resolvedBy: row.resolved_by,
        })),
      );
    } catch (error) {
      return requestError(error, "The issue queue could not be loaded. Please try again.");
    }
  }

  async function fetchAdminRequestIssueContext(issueId: string): Promise<ServiceResult<AdminRequestIssueContext>> {
    try {
      const { data, error } = await client.rpc("admin_get_request_issue_context", { p_issue_id: issueId });
      if (error) return requestError(error, "The transaction history could not be loaded.");
      const row = data as {
        issue_id?: string;
        issue_type?: string;
        request?: Record<string, unknown>;
        statements?: Array<Record<string, unknown>>;
      } | null;
      const request = row?.request;
      if (!row?.issue_id || !request) throw new Error("Unconfirmed transaction-history response");
      const issueType = (value: unknown): RequestIssueType => REQUEST_ISSUE_TYPES.includes(value as RequestIssueType) ? value as RequestIssueType : "other";
      const statements = (row.statements ?? []).map(statement => ({
        id: String(statement.id ?? ""),
        reporterId: String(statement.reporter_id ?? ""),
        reporterName: String(statement.reporter_name ?? "Unknown"),
        reporterRole: statement.reporter_role === "owner" ? "owner" as const : "requester" as const,
        issueType: issueType(statement.issue_type),
        reason: String(statement.reason ?? ""),
        description: statement.description == null ? null : String(statement.description),
        status: statement.status as RequestIssueStatus,
        reportedAt: String(statement.reported_at ?? ""),
        resolvedAt: statement.resolved_at == null ? null : String(statement.resolved_at),
        resolutionNote: statement.resolution_note == null ? null : String(statement.resolution_note),
      }));
      return ok({
        issueId: row.issue_id,
        issueType: issueType(row.issue_type),
        request: {
          id: String(request.id ?? ""),
          listingId: String(request.listing_id ?? ""),
          listingTitle: String(request.listing_title ?? "Listing history"),
          requestType: String(request.request_type ?? "sell") as ListingType,
          status: String(request.status ?? "pending") as RequestStatus,
          startDate: request.start_date == null ? null : String(request.start_date).slice(0, 10),
          endDate: request.end_date == null ? null : String(request.end_date).slice(0, 10),
          createdAt: String(request.created_at ?? ""),
          updatedAt: String(request.updated_at ?? ""),
          decidedAt: request.decided_at == null ? null : String(request.decided_at),
          handedOverAt: request.handed_over_at == null ? null : String(request.handed_over_at),
          completedAt: request.completed_at == null ? null : String(request.completed_at),
          cancelledAt: request.cancelled_at == null ? null : String(request.cancelled_at),
          cancelledBy: request.cancelled_by == null ? null : String(request.cancelled_by),
          cancellationReason: request.cancellation_reason == null ? null : String(request.cancellation_reason),
          decisionNote: request.decision_note == null ? null : String(request.decision_note),
          message: request.message == null ? null : String(request.message),
          selectedGuarantee: request.selected_guarantee == null ? null : String(request.selected_guarantee),
          agreedPrice: numberOrNull(request.agreed_price as number | string | null),
          rentalDays: numberOrNull(request.rental_days as number | string | null),
          listingSnapshot: (request.listing_snapshot ?? {}) as Record<string, unknown>,
          agreedTerms: (request.agreed_terms ?? {}) as Record<string, unknown>,
          ownerHandoverConfirmedAt: request.owner_handover_confirmed_at == null ? null : String(request.owner_handover_confirmed_at),
          requesterHandoverConfirmedAt: request.requester_handover_confirmed_at == null ? null : String(request.requester_handover_confirmed_at),
          ownerReturnConfirmedAt: request.owner_return_confirmed_at == null ? null : String(request.owner_return_confirmed_at),
          requesterReturnConfirmedAt: request.requester_return_confirmed_at == null ? null : String(request.requester_return_confirmed_at),
          requesterName: String(request.requester_name ?? "Unknown"),
          ownerName: String(request.owner_name ?? "Unknown"),
        },
        statements,
      });
    } catch (error) {
      return requestError(error, "The transaction history could not be loaded. Please try again.");
    }
  }

  /**
   * Records an admin decision. The decision is the outcome of the review; it
   * completes nothing by itself - the participants continue the transaction
   * (for example the owner confirms the return) or stop it through the normal
   * request actions.
   */
  async function resolveAdminRequestIssue(
    issueId: string,
    decision: "resolved" | "dismissed",
    note?: string,
  ): Promise<ServiceResult<{ id: string; status: RequestIssueStatus; resolvedAt: string | null; resolutionNote: string | null }>> {
    const trimmedNote = (note ?? "").trim();
    if (trimmedNote.length < 3 || trimmedNote.length > MAX_ISSUE_DESCRIPTION) {
      return fail({
        code: "validation",
        message: `Enter a resolution reason of 3–${MAX_ISSUE_DESCRIPTION} characters.`,
      });
    }

    try {
      const { data, error } = await client.rpc("admin_resolve_request_issue", {
        p_issue_id: issueId,
        p_decision: decision,
        p_note: trimmedNote || null,
      });
      if (error) return requestError(error, "The issue could not be closed.");
      const row = data as {
        id: string;
        status: RequestIssueStatus;
        resolved_at?: string | null;
        resolution_note?: string | null;
      };
      return ok({
        id: row.id,
        status: row.status,
        resolvedAt: row.resolved_at ?? null,
        resolutionNote: row.resolution_note ?? null,
      });
    } catch (error) {
      return requestError(error, "The issue could not be closed. Please try again.");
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
    retryRequestEmail,
    confirmHandover,
    confirmReturn,
    fetchContactDetails,
    fetchBookedRanges,
    reportRequestIssue,
    fetchMyRequestIssues,
    fetchAdminRequestIssues,
    fetchAdminRequestIssueContext,
    resolveAdminRequestIssue,
    fetchSentRequests,
    fetchReceivedRequests,
    fetchAllRequests,
  };
}

export type RequestsService = ReturnType<typeof createRequestsService>;
