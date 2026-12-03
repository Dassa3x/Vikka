import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RequestsPanel } from "./RequestsPanel";
import type { RequestRecord, RequestStatus, RequestsService } from "../services/requests";
import { fail, ok } from "../services/types";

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

const accepted = (overrides: Partial<RequestRecord> = {}): RequestRecord => ({
  ...base,
  status: "accepted",
  decidedAt: "2026-12-03T09:00:00Z",
  agreedTerms: { title: "Tripod", price: 350, rental_days: 2, agreed_price: 700 },
  agreedPrice: 700,
  rentalDays: 2,
  requesterName: "User B",
  ownerName: "Seller A",
  ...overrides,
});

const actionResult = (status: RequestStatus) =>
  ok({ id: "request-1", status, overlapProtected: true, agreedPrice: null, rentalDays: null, cancellationPolicy: "pending_confirmation" });

function makeService(overrides: Partial<RequestsService> = {}): RequestsService {
  return {
    submitRequest: vi.fn(),
    respondToRequest: vi.fn(async () => actionResult("accepted")),
    cancelRequest: vi.fn(async () => actionResult("cancelled")),
    confirmHandover: vi.fn(async () => actionResult("accepted")),
    confirmReturn: vi.fn(async () => actionResult("completed")),
    fetchContactDetails: vi.fn(async () =>
      ok({ available: true, participant: "requester" as const, fullName: "User B", email: "b@student.cinec.edu" }),
    ),
    fetchBookedRanges: vi.fn(async () => ok([])),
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
        .mockResolvedValue(ok([{ ...base, status: "rejected" as const, decidedAt: "2026-12-03T09:00:00Z" }])),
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
              decidedAt: "2026-12-03T09:00:00Z",
              cancelledAt: "2026-12-03T09:00:00Z",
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
      cancelRequest: vi.fn(async () => fail({ code: "invalid", message: "A request can only be cancelled before the handover is confirmed" })),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A request can only be cancelled before the handover is confirmed",
    );
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("records the requester's handover confirmation and waits for the owner", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchSentRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([accepted()]))
        .mockResolvedValue(ok([accepted({ requesterHandoverConfirmedAt: "2026-12-10T08:00:00Z" })])),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Confirm handover" }));

    await waitFor(() => expect(service.confirmHandover).toHaveBeenCalledWith("request-1"));
    expect(await screen.findByText(/You confirmed the handover on/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for the other participant/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm handover" })).not.toBeInTheDocument();
  });

  it("completes a rental when the owner confirms the return", async () => {
    const user = userEvent.setup();
    const handedOver = accepted({
      status: "handed_over",
      handedOverAt: "2026-12-10T09:00:00Z",
      ownerHandoverConfirmedAt: "2026-12-10T09:00:00Z",
      requesterHandoverConfirmedAt: "2026-12-10T08:00:00Z",
    });
    const service = makeService({
      fetchReceivedRequests: vi
        .fn()
        .mockResolvedValueOnce(ok([handedOver]))
        .mockResolvedValue(ok([{ ...handedOver, status: "completed" as const, completedAt: "2026-12-12T09:00:00Z" }])),
    });
    render(<RequestsPanel direction="received" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Confirm return" }));

    await waitFor(() => expect(service.confirmReturn).toHaveBeenCalledWith("request-1"));
    expect(await screen.findByText("Completed")).toBeInTheDocument();
    expect(screen.getByText(/Completed on/)).toBeInTheDocument();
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

  it("offers no handover for a request accepted before the terms were recorded", async () => {
    const service = makeService({
      fetchReceivedRequests: vi.fn(async () =>
        ok([{ ...base, status: "accepted" as const, decidedAt: "2026-12-01T09:00:00Z", requesterName: "User B" }]),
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
