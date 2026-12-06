import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  CANCELLATION_WINDOW_MS,
  MAX_CANCELLATION_REASON,
  MAX_ISSUE_DESCRIPTION,
  MAX_ISSUE_REASON,
  canCancelRequest,
  createRequestsService,
  isWithinCancellationWindow,
  type RequestEmailNotifier,
  overlapsBookedRange,
  rentalDayCount,
  validateRentalDates,
} from "./requests";
import { formatPrice } from "./marketplace";

const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

describe("validateRentalDates", () => {
  it("accepts one to fourteen days starting today or later", () => {
    expect(validateRentalDates(day(1), day(3))).toBeNull();
    expect(validateRentalDates(day(0), day(14))).toBeNull();
  });

  it("requires both dates", () => {
    expect(validateRentalDates("", day(2))).toMatch(/pickup date and a return date/i);
  });

  it("refuses a return date that is not after the pickup date", () => {
    expect(validateRentalDates(day(2), day(2))).toMatch(/after the pickup/i);
    expect(validateRentalDates(day(3), day(2))).toMatch(/after the pickup/i);
  });

  it("refuses a pickup date in the past", () => {
    expect(validateRentalDates(day(-1), day(1))).toMatch(/past/i);
  });

  it("refuses more than fourteen days", () => {
    expect(validateRentalDates(day(1), day(16))).toMatch(/14 days/i);
  });
});

describe("overlapsBookedRange", () => {
  const booked = [{ startDate: "2026-12-10", endDate: "2026-12-12" }];

  it("finds a range that shares a day", () => {
    expect(overlapsBookedRange("2026-12-11", "2026-12-13", booked)).toEqual(booked[0]);
    expect(overlapsBookedRange("2026-12-08", "2026-12-10", booked)).toEqual(booked[0]);
  });

  it("treats the return day as booked", () => {
    expect(overlapsBookedRange("2026-12-12", "2026-12-14", booked)).toEqual(booked[0]);
  });

  it("allows dates before and after the booking", () => {
    expect(overlapsBookedRange("2026-12-07", "2026-12-09", booked)).toBeNull();
    expect(overlapsBookedRange("2026-12-13", "2026-12-15", booked)).toBeNull();
    expect(overlapsBookedRange("2026-12-10", "2026-12-12", [])).toBeNull();
  });

  it("says nothing about incomplete dates", () => {
    expect(overlapsBookedRange("", "2026-12-11", booked)).toBeNull();
  });
});

describe("formatPrice", () => {
  it("shows donations as free and empty exchanges as open to offers", () => {
    expect(formatPrice({ type: "donate", price: 0, pricePeriod: null })).toBe("Free");
    expect(formatPrice({ type: "exchange", price: 0, pricePeriod: null })).toBe("Open to offers");
  });

  it("adds the period to rentals", () => {
    expect(formatPrice({ type: "rent", price: 350, pricePeriod: "day" })).toBe("Rs. 350 / day");
  });

  it("shows sale and exchange amounts without a period", () => {
    expect(formatPrice({ type: "sell", price: 4500, pricePeriod: null })).toBe("Rs. 4,500");
    expect(formatPrice({ type: "exchange", price: 1200, pricePeriod: null })).toBe("Rs. 1,200");
  });
});

type RpcHandler = (args: Record<string, unknown>) => { data?: unknown; error?: unknown };

/** Minimal Supabase stand-in that answers RPC calls from a table of handlers. */
function fakeRpc(handlers: Record<string, RpcHandler>, emailNotifier?: RequestEmailNotifier) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      const handler = handlers[name];
      if (!handler) throw new Error(`unexpected rpc ${name}`);
      return handler(args);
    },
  } as unknown as SupabaseClient;
  return { client, calls, service: createRequestsService(client, emailNotifier) };
}

const row = {
  id: "request-1",
  listing_id: "listing-1",
  requester_id: "user-b",
  owner_id: "user-a",
  listing_title: "Tripod",
  listing_status: "approved",
  listing_price: "350.00",
  listing_price_period: "day",
  listing_location: "CINEC Hostel",
  request_type: "rent",
  status: "accepted",
  start_date: "2026-12-10",
  end_date: "2026-12-12",
  message: "Can I collect after lectures?",
  decision_note: "Yes, at the gate.",
  created_at: "2026-12-03T08:00:00Z",
  decided_at: "2026-12-03T09:00:00Z",
  agreed_terms: { title: "Tripod", price: 350, rental_days: 2, agreed_price: 700 },
  agreed_price: "700.00",
  rental_days: 2,
  owner_handover_confirmed_at: null,
  requester_handover_confirmed_at: "2026-12-10T08:00:00Z",
  owner_return_confirmed_at: null,
  requester_return_confirmed_at: null,
  handed_over_at: null,
  completed_at: null,
  cancelled_at: null,
  cancelled_by: null,
  cancellation_reason: null,
  requester_name: "User B",
  owner_name: "Seller A",
  is_overdue: false,
  days_overdue: null,
};

const action = (status: string, extra: Record<string, unknown> = {}) => ({
  data: { id: "request-1", status, overlap_protected: true, cancellation_policy: "24h_from_acceptance_before_handover", ...extra },
  error: null,
});

describe("createRequestsService", () => {
  it("sends a trimmed message and no dates for a sale", async () => {
    const fake = fakeRpc({ submit_request: () => action("pending") });

    const result = await fake.service.submitRequest("listing-1", { message: "  Hello  " });

    expect(result.error).toBeNull();
    expect(result.data).toEqual({
      id: "request-1",
      status: "pending",
      overlapProtected: true,
      agreedPrice: null,
      rentalDays: null,
      cancellationPolicy: "24h_from_acceptance_before_handover",
    });
    expect(fake.calls).toEqual([
      {
        name: "submit_request",
        args: { p_listing_id: "listing-1", p_start_date: null, p_end_date: null, p_message: "Hello", p_selected_guarantee: null, p_agreement_accepted: false, p_agreement_version: null, p_agreement_details: null },
      },
    ]);
  });

  it("sends a customer request email only after the request RPC succeeds", async () => {
    const emailNotifier = vi.fn(async () => ({ status: "sent" as const }));
    const fake = fakeRpc({ submit_request: () => action("pending") }, emailNotifier);

    const result = await fake.service.submitRequest("listing-1", { message: "Please let me know." });

    expect(result.error).toBeNull();
    expect(result.data?.emailDelivery).toEqual({ status: "sent" });
    expect(emailNotifier).toHaveBeenCalledWith("request-1", "request_submitted");
  });

  it("sends a requester-only cancellation email after cancellation commits", async () => {
    const emailNotifier = vi.fn(async () => ({ status: "in_progress" as const }));
    const fake = fakeRpc({ cancel_request: () => action("cancelled") }, emailNotifier);

    const result = await fake.service.cancelRequest("request-1", "Plans changed");

    expect(result.error).toBeNull();
    expect(result.data?.emailDelivery).toEqual({ status: "in_progress" });
    expect(emailNotifier).toHaveBeenCalledWith("request-1", "request_cancelled");
  });

  it("refuses a message longer than the limit without calling the server", async () => {
    const fake = fakeRpc({});

    const result = await fake.service.submitRequest("listing-1", { message: "x".repeat(1001) });

    expect(result.error?.code).toBe("validation");
    expect(fake.calls).toEqual([]);
  });

  it("reads sent requests through list_my_requests and maps every lifecycle field", async () => {
    const fake = fakeRpc({ list_my_requests: () => ({ data: [row], error: null }) });

    const result = await fake.service.fetchSentRequests();

    expect(fake.calls[0]).toEqual({ name: "list_my_requests", args: { p_direction: "sent" } });
    expect(result.error).toBeNull();
    expect(result.data).toEqual([
      {
        id: "request-1",
        listingId: "listing-1",
        selectedGuarantee: null,
        rentalAgreement: null,
        requesterId: "user-b",
        ownerId: "user-a",
        requestType: "rent",
        status: "accepted",
        startDate: "2026-12-10",
        endDate: "2026-12-12",
        message: "Can I collect after lectures?",
        decisionNote: "Yes, at the gate.",
        createdAt: "2026-12-03T08:00:00Z",
        decidedAt: "2026-12-03T09:00:00Z",
        listingTitle: "Tripod",
        listingStatus: "approved",
        listingPrice: 350,
        listingPricePeriod: "day",
        listingLocation: "CINEC Hostel",
        agreedTerms: { title: "Tripod", price: 350, rental_days: 2, agreed_price: 700 },
        agreedPrice: 700,
        rentalDays: 2,
        ownerHandoverConfirmedAt: null,
        requesterHandoverConfirmedAt: "2026-12-10T08:00:00Z",
        ownerReturnConfirmedAt: null,
        requesterReturnConfirmedAt: null,
        handedOverAt: null,
        completedAt: null,
        cancelledAt: null,
        cancelledBy: null,
        cancellationReason: null,
        requesterName: "User B",
        ownerName: "Seller A",
        isOverdue: false,
        daysOverdue: null,
      },
    ]);
  });

  it("maps an overdue rental and keeps a row without the columns as not overdue", async () => {
    const fake = fakeRpc({
      list_my_requests: () => ({
        data: [
          { ...row, status: "handed_over", is_overdue: true, days_overdue: 3 },
          { ...row, id: "request-2", is_overdue: undefined, days_overdue: undefined },
        ],
        error: null,
      }),
    });

    const result = await fake.service.fetchAllRequests();

    expect(fake.calls[0]).toEqual({ name: "list_my_requests", args: { p_direction: "all" } });
    expect(result.data![0].isOverdue).toBe(true);
    expect(result.data![0].daysOverdue).toBe(3);
    expect(result.data![1].isOverdue).toBe(false);
    expect(result.data![1].daysOverdue).toBeNull();
  });

  it("keeps the participant names hidden and the terms empty while a request is pending", async () => {
    const fake = fakeRpc({
      list_my_requests: () => ({
        data: [{ ...row, status: "pending", decided_at: null, agreed_terms: {}, agreed_price: null, rental_days: null, requester_name: null, owner_name: null }],
        error: null,
      }),
    });

    const result = await fake.service.fetchReceivedRequests();

    expect(fake.calls[0].args).toEqual({ p_direction: "received" });
    expect(result.data![0].agreedTerms).toBeNull();
    expect(result.data![0].agreedPrice).toBeNull();
    expect(result.data![0].requesterName).toBeNull();
  });

  it("shows the server message when dates are already booked", async () => {
    const fake = fakeRpc({
      respond_to_request: () => ({ data: null, error: { code: "22023", message: "Those rental dates are already booked" } }),
    });

    const result = await fake.service.respondToRequest("request-1", "accepted");

    expect(result.error?.code).toBe("invalid");
    expect(result.error?.message).toBe("Those rental dates are already booked");
  });

  it("maps permission, duplicate and missing-row errors", async () => {
    const denied = fakeRpc({
      respond_to_request: () => ({ data: null, error: { code: "42501", message: "Only the listing owner can respond to this request" } }),
    });
    expect((await denied.service.respondToRequest("request-1", "accepted")).error?.code).toBe("permission_denied");

    const duplicate = fakeRpc({
      submit_request: () => ({ data: null, error: { code: "23505", message: "duplicate key value" } }),
    });
    expect((await duplicate.service.submitRequest("listing-1")).error?.code).toBe("duplicate");

    const missing = fakeRpc({
      cancel_request: () => ({ data: null, error: { code: "P0002", message: "Request not found" } }),
    });
    expect((await missing.service.cancelRequest("request-1")).error?.code).toBe("not_found");
  });

  it("falls back to a plain message for an unknown failure", async () => {
    const fake = fakeRpc({ cancel_request: () => ({ data: null, error: { message: "connection reset" } }) });

    const result = await fake.service.cancelRequest("request-1");

    expect(result.error?.code).toBe("unknown");
    expect(result.error?.message).toBe("The request could not be cancelled.");
  });

  it("cancels with an optional reason and refuses an overlong one", async () => {
    const fake = fakeRpc({ cancel_request: () => action("cancelled") });

    const result = await fake.service.cancelRequest("request-1", "  My plans changed  ");

    expect(result.data?.status).toBe("cancelled");
    expect(fake.calls[0].args).toEqual({ p_request_id: "request-1", p_reason: "My plans changed" });

    const before = fake.calls.length;
    const tooLong = await fake.service.cancelRequest("request-1", "x".repeat(MAX_CANCELLATION_REASON + 1));
    expect(tooLong.error?.code).toBe("validation");
    expect(fake.calls.length).toBe(before);
  });

  it("confirms the handover and the return", async () => {
    const fake = fakeRpc({
      confirm_handover: () => action("handed_over"),
      confirm_return: () => action("completed", { agreed_price: "700.00", rental_days: 2 }),
    });

    expect((await fake.service.confirmHandover("request-1")).data?.status).toBe("handed_over");
    expect((await fake.service.confirmReturn("request-1")).data).toEqual({
      id: "request-1",
      status: "completed",
      overlapProtected: true,
      agreedPrice: 700,
      rentalDays: 2,
      cancellationPolicy: "24h_from_acceptance_before_handover",
    });
    expect(fake.calls.map((call) => call.name)).toEqual(["confirm_handover", "confirm_return"]);
  });

  it("loads the contact details of the other participant, phone and pickup included", async () => {
    const fake = fakeRpc({
      request_contact_details: () => ({
        data: {
          available: true,
          participant: "requester",
          full_name: "User B",
          email: "b@student.cinec.edu",
          phone_number: "+94712345678",
          phone_verified: false,
          pickup_location: "Main library entrance",
        },
        error: null,
      }),
    });

    const result = await fake.service.fetchContactDetails("request-1");

    expect(fake.calls[0]).toEqual({ name: "request_contact_details", args: { p_request_id: "request-1" } });
    expect(result.data).toEqual({
      available: true,
      participant: "requester",
      fullName: "User B",
      email: "b@student.cinec.edu",
      phoneNumber: "+94712345678",
      phoneVerified: false,
      pickupLocation: "Main library entrance",
    });
  });

  it("keeps a contact row without phone columns as no phone and never verified", async () => {
    const fake = fakeRpc({
      request_contact_details: () => ({
        data: { available: true, participant: "owner", full_name: "Seller A", email: "a@student.cinec.edu" },
        error: null,
      }),
    });

    const result = await fake.service.fetchContactDetails("request-1");

    expect(result.data).toMatchObject({ phoneNumber: null, phoneVerified: false, pickupLocation: null });
  });

  it("loads the booked dates of a listing", async () => {
    const fake = fakeRpc({
      listing_booked_ranges: () => ({ data: [{ start_date: "2026-12-10", end_date: "2026-12-12" }], error: null }),
    });

    const result = await fake.service.fetchBookedRanges("listing-1");

    expect(fake.calls[0].args).toEqual({ p_listing_id: "listing-1" });
    expect(result.data).toEqual([{ startDate: "2026-12-10", endDate: "2026-12-12" }]);
  });
});

const issueRow = {
  id: "issue-1",
  request_id: "request-1",
  listing_title: "Tripod",
  request_type: "rent",
  request_status: "handed_over" as const,
  reporter_role: "owner" as const,
  issue_type: "return_dispute" as const,
  reason: "Wrong accessories returned",
  description: null,
  status: "open" as const,
  reported_at: "2026-12-10T09:00:00Z",
  resolved_at: null,
  resolution_note: null,
};

describe("request issues", () => {
  it("reports an issue with a trimmed reason and description", async () => {
    const fake = fakeRpc({
      report_request_issue: () => ({
        data: { id: "issue-1", request_id: "request-1", status: "open", reported_at: "2026-12-10T09:00:00Z" },
        error: null,
      }),
    });

    const result = await fake.service.reportRequestIssue("request-1", "  Wrong accessories  ", "  extra  ", "condition_or_damage");

    expect(result.data).toEqual({
      id: "issue-1",
      requestId: "request-1",
      status: "open",
      reportedAt: "2026-12-10T09:00:00Z",
    });
    expect(fake.calls[0].args).toEqual({
      p_request_id: "request-1",
      p_reason: "Wrong accessories",
      p_description: "extra",
      p_issue_type: "condition_or_damage",
    });
  });

  it("refuses a short, missing or overlong issue text without calling the server", async () => {
    const fake = fakeRpc({});

    expect((await fake.service.reportRequestIssue("request-1", "ab")).error?.code).toBe("validation");
    expect((await fake.service.reportRequestIssue("request-1", "   ")).error?.code).toBe("validation");
    expect((await fake.service.reportRequestIssue("request-1", "x".repeat(MAX_ISSUE_REASON + 1))).error?.code).toBe(
      "validation",
    );
    expect(
      (await fake.service.reportRequestIssue("request-1", "Broken item", "x".repeat(MAX_ISSUE_DESCRIPTION + 1)))
        .error?.code,
    ).toBe("validation");
    expect(fake.calls).toEqual([]);
  });

  it("shows the server message when a duplicate report exists", async () => {
    const fake = fakeRpc({
      report_request_issue: () => ({
        data: null,
        error: { code: "22023", message: "You already have an open issue on this request" },
      }),
    });

    const result = await fake.service.reportRequestIssue("request-1", "Wrong accessories");

    expect(result.error?.code).toBe("invalid");
    expect(result.error?.message).toBe("You already have an open issue on this request");
  });

  it("lists my own issue reports", async () => {
    const fake = fakeRpc({ my_request_issues: () => ({ data: [issueRow], error: null }) });

    const result = await fake.service.fetchMyRequestIssues();

    expect(fake.calls[0].name).toBe("my_request_issues");
    expect(result.data).toEqual([
      {
        id: "issue-1",
        requestId: "request-1",
        listingTitle: "Tripod",
        requestType: "rent",
        requestStatus: "handed_over",
        reporterRole: "owner",
        issueType: "return_dispute",
        reason: "Wrong accessories returned",
        description: null,
        status: "open",
        reportedAt: "2026-12-10T09:00:00Z",
        resolvedAt: null,
        resolutionNote: null,
      },
    ]);
  });

  it("asks the admin queue for the chosen status, defaulting to open", async () => {
    const fake = fakeRpc({
      admin_list_request_issues_dashboard: () => ({
        data: [
          {
            ...issueRow,
            reporter_id: "user-a",
            reporter_name: "Seller A",
            other_participant_id: "user-b",
            other_participant_name: "User B",
            resolved_by: null,
          },
        ],
        error: null,
      }),
    });

    const open = await fake.service.fetchAdminRequestIssues();
    expect(fake.calls[0].args).toEqual({ p_status: "open" });

    const all = await fake.service.fetchAdminRequestIssues("all");
    expect(fake.calls[1].args).toEqual({ p_status: "all" });
    expect(all.data![0]).toMatchObject({
      reporterId: "user-a",
      reporterName: "Seller A",
      otherParticipantId: "user-b",
      otherParticipantName: "User B",
      resolvedBy: null,
    });
    expect(open.data![0].reason).toBe("Wrong accessories returned");
  });

  it("maps the admin-only refusal", async () => {
    const fake = fakeRpc({
      admin_list_request_issues_dashboard: () => ({
        data: null,
        error: { code: "42501", message: "Only admins can see transaction issues" },
      }),
    });

    const result = await fake.service.fetchAdminRequestIssues();

    expect(result.error?.code).toBe("permission_denied");
    expect(result.error?.message).toBe("Only admins can see transaction issues");
  });

  it("records an admin decision with a required trimmed reason", async () => {
    const fake = fakeRpc({
      admin_resolve_request_issue: () => ({
        data: { id: "issue-1", status: "dismissed", resolved_at: "2026-12-11T09:00:00Z", resolution_note: "Not a real problem" },
        error: null,
      }),
    });

    const result = await fake.service.resolveAdminRequestIssue("issue-1", "dismissed", "  Not a real problem  ");

    expect(fake.calls[0].args).toEqual({
      p_issue_id: "issue-1",
      p_decision: "dismissed",
      p_note: "Not a real problem",
    });
    expect(result.data).toEqual({
      id: "issue-1",
      status: "dismissed",
      resolvedAt: "2026-12-11T09:00:00Z",
      resolutionNote: "Not a real problem",
    });

    const before = fake.calls.length;
    const tooShort = await fake.service.resolveAdminRequestIssue("issue-1", "resolved", "no");
    expect(tooShort.error?.code).toBe("validation");
    const tooLong = await fake.service.resolveAdminRequestIssue("issue-1", "resolved", "x".repeat(MAX_ISSUE_DESCRIPTION + 1));
    expect(tooLong.error?.code).toBe("validation");
    expect(fake.calls.length).toBe(before);
  });
});

describe("cancellation window helpers", () => {
  const accepted = {
    status: "accepted" as const,
    decidedAt: "2026-12-03T09:00:00Z",
    ownerHandoverConfirmedAt: null,
    requesterHandoverConfirmedAt: null,
  };
  const acceptedAt = Date.parse("2026-12-03T09:00:00Z");

  it("counts rental days as the return date minus the pickup date", () => {
    expect(rentalDayCount("2026-12-05", "2026-12-07")).toBe(2);
    expect(rentalDayCount("2026-12-05", "2026-12-05")).toBe(0);
  });

  it("keeps cancellation open until exactly 24 hours after acceptance", () => {
    expect(canCancelRequest(accepted, true, acceptedAt + CANCELLATION_WINDOW_MS - 1)).toBe(true);
    expect(canCancelRequest(accepted, true, acceptedAt + CANCELLATION_WINDOW_MS)).toBe(false);
    expect(canCancelRequest(accepted, false, acceptedAt + CANCELLATION_WINDOW_MS - 1)).toBe(true);
    expect(isWithinCancellationWindow(accepted, acceptedAt + CANCELLATION_WINDOW_MS - 1)).toBe(true);
    expect(isWithinCancellationWindow(accepted, acceptedAt + CANCELLATION_WINDOW_MS)).toBe(false);
  });

  it("closes cancellation at the first handover confirmation, whatever the status", () => {
    expect(
      canCancelRequest(
        { ...accepted, ownerHandoverConfirmedAt: "2026-12-03T10:00:00Z" },
        true,
        acceptedAt + 60_000,
      ),
    ).toBe(false);
    expect(
      canCancelRequest(
        { ...accepted, requesterHandoverConfirmedAt: "2026-12-03T10:00:00Z" },
        false,
        acceptedAt + 60_000,
      ),
    ).toBe(false);
  });

  it("lets only the requester withdraw a pending request", () => {
    const pending = { status: "pending" as const, decidedAt: null, ownerHandoverConfirmedAt: null, requesterHandoverConfirmedAt: null };
    expect(canCancelRequest(pending, true)).toBe(true);
    expect(canCancelRequest(pending, false)).toBe(false);
  });

  it("refuses cancellation of handed-over, declined, cancelled or completed requests", () => {
    for (const status of ["handed_over", "rejected", "cancelled", "completed"] as const) {
      expect(canCancelRequest({ ...accepted, status }, true)).toBe(false);
    }
  });

  it("refuses cancellation when the acceptance time is missing", () => {
    expect(canCancelRequest({ ...accepted, decidedAt: null }, true)).toBe(false);
  });
});
