import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RequestsPanel } from "./RequestsPanel";
import type { RequestRecord, RequestsService } from "../services/requests";
import { fail, ok } from "../services/types";

const request: RequestRecord = {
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
  listingPrice: 350,
  listingPricePeriod: "day",
  listingLocation: "CINEC Hostel",
};

function makeService(overrides: Partial<RequestsService> = {}): RequestsService {
  return {
    submitRequest: vi.fn(),
    respondToRequest: vi.fn(async () => ok({ id: "request-1", status: "accepted" as const, overlapProtected: false })),
    cancelRequest: vi.fn(async () => ok({ id: "request-1", status: "cancelled" as const, overlapProtected: false })),
    fetchSentRequests: vi.fn(async () => ok([request])),
    fetchReceivedRequests: vi.fn(async () => ok([request])),
    ...overrides,
  } as unknown as RequestsService;
}

describe("RequestsPanel", () => {
  it("lets the owner accept a pending request and marks it accepted", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestsPanel direction="received" service={service} />);

    expect(await screen.findByText("Tripod")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Accept" }));

    await waitFor(() => expect(service.respondToRequest).toHaveBeenCalledWith("request-1", "accepted"));
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText(/Not a confirmed booking yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("lets the owner decline", async () => {
    const user = userEvent.setup();
    const service = makeService({
      respondToRequest: vi.fn(async () => ok({ id: "request-1", status: "rejected" as const, overlapProtected: false })),
    });
    render(<RequestsPanel direction="received" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Decline" }));

    await waitFor(() => expect(service.respondToRequest).toHaveBeenCalledWith("request-1", "rejected"));
    expect(await screen.findByText("Declined")).toBeInTheDocument();
  });

  it("lets the requester cancel and shows a server refusal", async () => {
    const user = userEvent.setup();
    const service = makeService({
      cancelRequest: vi.fn(async () =>
        fail({ code: "invalid", message: "Only pending requests can be cancelled" }),
      ),
    });
    render(<RequestsPanel direction="sent" service={service} />);

    await user.click(await screen.findByRole("button", { name: "Cancel request" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only pending requests can be cancelled");
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("shows an empty state when there is nothing", async () => {
    const service = makeService({ fetchSentRequests: vi.fn(async () => ok([])) });
    render(<RequestsPanel direction="sent" service={service} />);

    expect(await screen.findByText("You have not sent any request yet.")).toBeInTheDocument();
  });
});
