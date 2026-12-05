import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RequestsPanel } from "./RequestsPanel";
import type { RequestIssue, RequestRecord, RequestStatus, RequestsService } from "../services/requests";
import { fail, ok } from "../services/types";

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const base: RequestRecord = {
  id: "request-1",
  listingId: "listing-1",
  requesterId: "user-b",
  ownerId: "user-a",
  requestType: "rent",
  status: "pending",
  startDate: "2026-12-10",
  endDate: "2026-12-12",
  message: "Can I collect after lectures?",
  decisionNote: null,
  createdAt: "2026-12-03T08:00:00Z",
  decidedAt: null,
  listingTitle: "Tripod",
  listingStatus: "approved",
  listingPrice: 350,
  listingPricePeriod: "day",
  listingLocation: "CINEC Hostel",
  agreedTerms: null,
  agreedPrice: null,
  rentalDays: null,
  ownerHandoverConfirmedAt: null,
  requesterHandoverConfirmedAt: null,
  ownerReturnConfirmedAt: null,
  requesterReturnConfirmedAt: null,
  handedOverAt: null,
  completedAt: null,
  cancelledAt: null,
  cancelledBy: null,
  cancellationReason: null,
  requesterName: null,
  ownerName: null,
  isOverdue: false,
  daysOverdue: null,
};

// Accepted one hour ago: deterministically inside the 24-hour window.
const accepted = (overrides: Partial<RequestRecord> = {}): RequestRecord => ({
  ...base,
  status: "accepted",
  decidedAt: hoursAgo(1),
  agreedTerms: { title: "Tripod", price: 350, rental_days: 2, agreed_price: 700 },
  agreedPrice: 700,
  rentalDays: 2,
  requesterName: "User B",
  ownerName: "Seller A",
  ...overrides,
});

const handedOver = (overrides: Partial<RequestRecord> = {}): RequestRecord =>
  accepted({
    status: "handed_over",
    handedOverAt: hoursAgo(2),
    ownerHandoverConfirmedAt: hoursAgo(2),
    requesterHandoverConfirmedAt: hoursAgo(2.5),
    ...overrides,
  });

const openIssue: RequestIssue = {
  id: "issue-1",
  requestId: "request-1",
  listingTitle: "Tripod",
  requestType: "rent",
  requestStatus: "handed_over",
  reporterRole: "owner",
  reason: "The item was returned with the wrong accessories",
  description: null,
  status: "open",
  reportedAt: new Date().toISOString(),
  resolvedAt: null,
  resolutionNote: null,
};

const actionResult = (status: RequestStatus) =>
  ok({
    id: "request-1",
    status,
    overlapProtected: true,
    agreedPrice: null,
    rentalDays: null,
    cancellationPolicy: "24h_from_acceptance_before_handover",
  });

function makeService(overrides: Partial<RequestsService> = {}): RequestsService {
  return {
    submitRequest: vi.fn(),
    respondToRequest: vi.fn(async () => actionResult("accepted")),
    cancelRequest: vi.fn(async () => actionResult("cancelled")),
    confirmHandover: vi.fn(async () => actionResult("accepted")),
    confirmReturn: vi.fn(async () => actionResult("completed")),
    fetchContactDetails: vi.fn(async () =>
      ok({
        available: true,
        participant: "requester" as const,
        fullName: "User B",
        email: "b@student.cinec.edu",
        phoneNumber: null,
        phoneVerified: false,
        pickupLocation: null,
      }),
    ),
    fetchBookedRanges: vi.fn(async () => ok([])),
    fetchMyRequestIssues: vi.fn(async () => ok([])),
    reportRequestIssue: vi.fn(async () =>
      ok({ id: "issue-1", requestId: "request-1", status: "open" as const, reportedAt: new Date().toISOString() }),
    ),
    fetchAdminRequestIssues: vi.fn(async () => ok([])),
    resolveAdminRequestIssue: vi.fn(async () =>
      ok({ id: "issue-1", status: "resolved" as const, resolvedAt: null, resolutionNote: null }),
    ),
    fetchSentRequests: vi.fn(async () => ok([base])),
    fetchReceivedRequests: vi.fn(async () => ok([base])),
    fetchAllRequests: vi.fn(async () => ok([base])),
    ...overrides,
  } as unknown as RequestsService;
}

describe("RequestsPanel", () => {
  it("lets the owner accept a pending request and shows the agreed terms", async () => {
    const user = userEvent.setup();
    const fetchReceivedRequests = vi
      .fn()
      .mockResolvedValueOnce(ok([base]))
      .mockResolvedValue(ok([accepted({ decisionNote: "Yes, at the gate." })]));
    const service = makeService({ fetchReceivedRequests });
    render(<RequestsPanel direction="received" service={service} />);

    expect(await screen.findByText("Tripod")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Accept" }));

    await waitFor(() => expect(service.respondToRequest).toHaveBeenCalledWith("request-1", "accepted"));
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText(/Rs\. 700 · 2 days at Rs\. 350 \/ day/)).toBeInTheDocument();
    expect(screen.getByText(/these dates are booked for this request/i)).toBeInTheDocument();
    expect(screen.getByText(/Requester:/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm handover" })).toBeInTheDocument();
  });

  it("lets the owner decline", async () => {
    const user = userEvent.setup();
    const service = makeService({
      respondToRequest: vi.fn(async () => actionResult("rejected")),
      fetchReceivedRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([base]))
        .mockResolvedValue(ok([{ ...base, status: "rejected" as const, decidedAt: hoursAgo(1) }])),
    });
    render(<RequestsPanel direction="received" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Decline" }));

    await waitFor(() => expect(service.respondToRequest).toHaveBeenCalledWith("request-1", "rejected"));
    expect(await screen.findByText("Declined")).toBeInTheDocument();
  });

  it("lets the requester cancel with a reason and shows who cancelled", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchSentRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([base]))
        .mockResolvedValue(
          ok([
            {
              ...base,
              status: "cancelled" as const,
              decidedAt: hoursAgo(1),
              cancelledAt: hoursAgo(0.5),
              cancelledBy: "user-b",
              cancellationReason: "My plans changed",
            },
          ]),
        ),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    await user.type(screen.getByLabelText(/Reason for cancelling/), "My plans changed");
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));

    await waitFor(() => expect(service.cancelRequest).toHaveBeenCalledWith("request-1", "My plans changed"));
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(screen.getByText(/by you/)).toBeInTheDocument();
    expect(screen.getByText(/My plans changed/)).toBeInTheDocument();
  });

  it("keeps the request when the requester changes their mind", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    await user.click(screen.getByRole("button", { name: "Keep request" }));

    expect(service.cancelRequest).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel request" })).toBeInTheDocument();
  });

  it("shows a server refusal and leaves the request unchanged", async () => {
    const user = userEvent.setup();
    const service = makeService({
      cancelRequest: vi.fn(async () =>
        fail({ code: "invalid", message: "A request can only be cancelled before the handover is confirmed" }),
      ),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A request can only be cancelled before the handover is confirmed",
    );
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("shows the 24-hour deadline for an accepted request", async () => {
    const service = makeService({ fetchSentRequests: vi.fn(async () => ok([accepted()])) });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText(/You can cancel until .* \(Sri Lanka time\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel accepted request" })).toBeInTheDocument();
  });

  it("closes cancellation once the 24-hour window has ended", async () => {
    const service = makeService({
      fetchSentRequests: vi.fn(async () => ok([accepted({ decidedAt: hoursAgo(25) })])),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel accepted request" })).not.toBeInTheDocument();
    expect(screen.getByText(/24-hour cancellation window ended/)).toBeInTheDocument();
  });

  it("closes cancellation once the handover has started", async () => {
    const service = makeService({
      fetchReceivedRequests: vi.fn(async () => ok([accepted({ ownerHandoverConfirmedAt: hoursAgo(0.5) })])),
    });
    render(<RequestsPanel direction="received" service={service} />);

    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel accepted request" })).not.toBeInTheDocument();
    expect(screen.getByText(/The handover has started, so this request can no longer be cancelled/)).toBeInTheDocument();
  });

  it("records the requester's handover confirmation and waits for the owner", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchSentRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([accepted()]))
        .mockResolvedValue(ok([accepted({ requesterHandoverConfirmedAt: hoursAgo(0.2) })])),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Confirm handover" }));

    await waitFor(() => expect(service.confirmHandover).toHaveBeenCalledWith("request-1"));
    expect(await screen.findByText(/You confirmed the handover on/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for the other participant/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm handover" })).not.toBeInTheDocument();
  });

  it("lets the customer report the return and waits for the owner to confirm receipt", async () => {
    const user = userEvent.setup();
    const service = makeService({
      confirmReturn: vi.fn(async () => actionResult("handed_over")),
      fetchSentRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([handedOver()]))
        .mockResolvedValue(ok([handedOver({ requesterReturnConfirmedAt: hoursAgo(0.2) })])),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Report return" }));

    await waitFor(() => expect(service.confirmReturn).toHaveBeenCalledWith("request-1"));
    expect(await screen.findByText(/You reported the return on/)).toBeInTheDocument();
    expect(screen.getByText(/The owner will check the item and confirm receipt/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Report return" })).not.toBeInTheDocument();
  });

  it("lets the owner confirm receipt only after the customer reported", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchReceivedRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([handedOver({ requesterReturnConfirmedAt: hoursAgo(1) })]))
        .mockResolvedValue(
          ok([
            handedOver({
              requesterReturnConfirmedAt: hoursAgo(1),
              ownerReturnConfirmedAt: hoursAgo(0.2),
              status: "completed",
              completedAt: hoursAgo(0.2),
            }),
          ]),
        ),
    });
    render(<RequestsPanel direction="received" service={service} />);

    const button = await screen.findByRole("button", { name: "Confirm receipt" });
    expect(button).toBeEnabled();
    await user.click(button);

    await waitFor(() => expect(service.confirmReturn).toHaveBeenCalledWith("request-1"));
    expect(await screen.findByText("Completed")).toBeInTheDocument();
  });

  it("keeps the owner's receipt confirmation disabled until the customer reports", async () => {
    const service = makeService({ fetchReceivedRequests: vi.fn(async () => ok([handedOver()])) });
    render(<RequestsPanel direction="received" service={service} />);

    const button = await screen.findByRole("button", { name: "Confirm receipt" });
    expect(button).toBeDisabled();
    expect(
      screen.getByText(/The customer has not reported the return yet\. Check the item first/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Report return" })).not.toBeInTheDocument();
  });

  it("offers the customer no receipt confirmation at all", async () => {
    const service = makeService({ fetchSentRequests: vi.fn(async () => ok([handedOver()])) });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByRole("button", { name: "Report return" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm receipt" })).not.toBeInTheDocument();
  });

  it("reveals the other participant's email only on request", async () => {
    const user = userEvent.setup();
    const service = makeService({ fetchSentRequests: vi.fn(async () => ok([accepted()])) });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByText(/Owner:/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "b@student.cinec.edu" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show contact details" }));

    await waitFor(() => expect(service.fetchContactDetails).toHaveBeenCalledWith("request-1"));
    expect(await screen.findByRole("link", { name: "b@student.cinec.edu" })).toHaveAttribute(
      "href",
      "mailto:b@student.cinec.edu",
    );
  });

  it("offers contact details while the request is still pending", async () => {
    const service = makeService({ fetchSentRequests: vi.fn(async () => ok([base])) });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByRole("button", { name: "Show contact details" })).toBeInTheDocument();
  });

  it("shows the phone number and the pickup location once contact details are loaded", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchSentRequests: vi.fn(async () => ok([accepted()])),
      fetchContactDetails: vi.fn(async () =>
        ok({
          available: true,
          participant: "owner" as const,
          fullName: "Seller A",
          email: "a@student.cinec.edu",
          phoneNumber: "+94712345678",
          phoneVerified: false,
          pickupLocation: "Main library entrance",
        }),
      ),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Show contact details" }));

    const phoneLink = await screen.findByRole("link", { name: "+94712345678" });
    expect(phoneLink).toHaveAttribute("href", "tel:+94712345678");
    expect(screen.getByText(/not verified/)).toBeInTheDocument();
    expect(screen.getByText(/Main library entrance/)).toBeInTheDocument();
  });

  it("stops sharing contact details after a cancellation", async () => {
    const service = makeService({
      fetchSentRequests: vi.fn(async () => ok([{ ...base, status: "cancelled" as const, decidedAt: hoursAgo(1) }])),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByText(/Contact details are no longer shared because this request was cancelled/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show contact details" })).not.toBeInTheDocument();
  });

  it("lets a participant report a transaction issue and shows the open report", async () => {
    const user = userEvent.setup();
    const fetchMyRequestIssues = vi
      .fn()
      .mockResolvedValueOnce(ok([]))
      .mockResolvedValue(ok([openIssue]));
    const reportRequestIssue = vi.fn(async () =>
      ok({ id: "issue-1", requestId: "request-1", status: "open" as const, reportedAt: new Date().toISOString() }),
    );
    const service = makeService({
      fetchReceivedRequests: vi.fn(async () => ok([handedOver()])),
      fetchMyRequestIssues,
      reportRequestIssue,
    });
    render(<RequestsPanel direction="received" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Report an issue" }));
    await user.type(
      screen.getByLabelText(/What went wrong/),
      "The item was returned with the wrong accessories",
    );
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() =>
      expect(reportRequestIssue).toHaveBeenCalledWith(
        "request-1",
        "The item was returned with the wrong accessories",
        "",
      ),
    );
    expect(await screen.findByText(/Issue reported/)).toBeInTheDocument();
    expect(screen.getByText(/An admin will review it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Report an issue" })).not.toBeInTheDocument();
  });

  it("blocks the owner's receipt confirmation while an issue is open", async () => {
    const service = makeService({
      fetchReceivedRequests: vi.fn(async () => ok([handedOver({ requesterReturnConfirmedAt: hoursAgo(1) })])),
      fetchMyRequestIssues: vi.fn(async () => ok([openIssue])),
    });
    render(<RequestsPanel direction="received" service={service} />);

    const button = await screen.findByRole("button", { name: "Confirm receipt" });
    expect(button).toBeDisabled();
    expect(screen.getByText(/An issue is open on this request/)).toBeInTheDocument();
  });

  it("offers no handover for a request accepted before the terms were recorded", async () => {
    const service = makeService({
      fetchReceivedRequests: vi.fn(async () =>
        ok([{ ...base, status: "accepted" as const, decidedAt: hoursAgo(1), requesterName: "User B" }]),
      ),
    });
    render(<RequestsPanel direction="received" service={service} />);

    expect(await screen.findByText(/accepted before the agreed terms were recorded/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm handover" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel accepted request" })).toBeInTheDocument();
  });

  it("shows an empty state when there is nothing", async () => {
    const service = makeService({ fetchSentRequests: vi.fn(async () => ok([])) });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByText("You have not sent any request yet.")).toBeInTheDocument();
  });
});