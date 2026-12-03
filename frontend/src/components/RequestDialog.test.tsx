import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RequestDialog } from "./RequestDialog";
import type { ListingSummary } from "../services/marketplace";
import type { RequestsService } from "../services/requests";
import { fail, ok } from "../services/types";

const rentListing: ListingSummary = {
  id: "listing-1",
  title: "Tripod",
  description: "",
  type: "rent",
  typeLabel: "Rent",
  price: 350,
  pricePeriod: "day",
  location: "CINEC Hostel",
  condition: "Good",
  categoryId: 1,
  categoryName: "Cameras & Accessories",
  status: "approved",
  sellerId: "seller-1",
  guaranteeOptions: [],
  createdAt: new Date().toISOString(),
  rejectionReason: null,
  photos: [],
  photosFailed: false,
};

const sellListing: ListingSummary = { ...rentListing, id: "listing-2", type: "sell", typeLabel: "Sell", price: 4500, pricePeriod: null };

function makeService(overrides: Partial<RequestsService> = {}): RequestsService {
  return {
    submitRequest: vi.fn(async () => ok({ id: "request-1", status: "pending" as const, overlapProtected: false })),
    respondToRequest: vi.fn(),
    cancelRequest: vi.fn(),
    fetchSentRequests: vi.fn(async () => ok([])),
    fetchReceivedRequests: vi.fn(async () => ok([])),
    ...overrides,
  } as unknown as RequestsService;
}

const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date(Date.now() + offset * 86_400_000));

describe("RequestDialog", () => {
  it("asks for rental dates and refuses to send without them", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/pickup date and a return date/i);
    expect(service.submitRequest).not.toHaveBeenCalled();
  });

  it("refuses a return date before the pickup date", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await user.type(screen.getByLabelText("Pickup date"), day(4));
    await user.type(screen.getByLabelText("Return date"), day(2));
    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/after the pickup/i);
    expect(service.submitRequest).not.toHaveBeenCalled();
  });

  it("sends a valid rental request and shows success only after the server accepts", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<RequestDialog listing={rentListing} service={service} onClose={() => {}} />);

    await user.type(screen.getByLabelText("Pickup date"), day(2));
    await user.type(screen.getByLabelText("Return date"), day(4));
    await user.type(screen.getByLabelText(/Message to the owner/), "Can I collect after lectures?");
    await user.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() =>
      expect(service.submitRequest).toHaveBeenCalledWith("listing-1", {
        startDate: day(2),
        endDate: day(4),
        message: "Can I collect after lectures?",
      }),
    );
    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(screen.getByText(/requested, not reserved/i)).toBeInTheDocument();
  });

  it("does not ask for dates on a sale and shows the server error", async () => {
    const user = userEvent.setup();
    const service = makeService({
      submitRequest: vi.fn(async () =>
        fail({ code: "permission_denied", message: "You cannot request your own listing" }),
      ),
    });
    render(<RequestDialog listing={sellListing} service={service} onClose={() => {}} />);

    expect(screen.queryByLabelText("Pickup date")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send request" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You cannot request your own listing");
    expect(screen.queryByRole("heading", { name: "Request sent" })).not.toBeInTheDocument();
  });
});
