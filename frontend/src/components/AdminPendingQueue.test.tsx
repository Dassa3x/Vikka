import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdminPendingQueue } from "./AdminPendingQueue";
import type { ModerationService, PendingListing } from "../services/moderation";
import { fail, ok } from "../services/types";

const listing: PendingListing = {
  id: "listing-1",
  sellerId: "seller-1",
  title: "Scientific calculator",
  description: "Used for one semester.",
  type: "sell",
  typeLabel: "Sell",
  price: 4500,
  pricePeriod: null,
  location: "Malabe",
  condition: "Good",
  categoryId: 1,
  categoryName: "Calculators",
  guaranteeOptions: ["Return in same condition"],
  createdAt: new Date().toISOString(),
  photos: [{ id: "photo-1", url: "https://photos.test/one.png", sortOrder: 0 }],
};

function makeService(overrides: Partial<ModerationService> = {}): ModerationService {
  return {
    fetchPendingListings: vi.fn(async () => ok([listing])),
    approveListing: vi.fn(async () => ok("approved" as const)),
    rejectListing: vi.fn(async () => ok("rejected" as const)),
    fetchModerationLog: vi.fn(async () => ok([])),
    ...overrides,
  } as ModerationService;
}

async function openListing(user: ReturnType<typeof userEvent.setup>, service: ModerationService, currentUserId: string | null = "admin-1") {
  render(<AdminPendingQueue service={service} currentUserId={currentUserId} />);
  await user.click(await screen.findByRole("button", { name: /Scientific calculator/ }));
}

describe("AdminPendingQueue", () => {
  it("lists pending listings and opens one for review", async () => {
    const user = userEvent.setup();
    const service = makeService();
    render(<AdminPendingQueue service={service} currentUserId="admin-1" />);

    expect(await screen.findByText("1 pending listings")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Scientific calculator/ }));

    expect(screen.getByRole("heading", { name: "Scientific calculator" })).toBeInTheDocument();
    expect(screen.getByText("Return in same condition")).toBeInTheDocument();
    expect(screen.getByAltText("Submitted photo of Scientific calculator")).toBeInTheDocument();
  });

  it("approves only after the service confirms and then clears the listing", async () => {
    const user = userEvent.setup();
    const service = makeService();
    await openListing(user, service);

    await user.click(screen.getByRole("button", { name: "Approve listing" }));

    await waitFor(() => expect(service.approveListing).toHaveBeenCalledWith("listing-1"));
    expect(await screen.findByRole("status")).toHaveTextContent(/is approved/i);
    expect(screen.getByText("0 pending listings")).toBeInTheDocument();
  });

  it("keeps the listing and shows the reason when approval fails", async () => {
    const user = userEvent.setup();
    const service = makeService({
      approveListing: vi.fn(async () => fail({ code: "permission_denied", message: "Admins cannot approve their own listing" })),
    });
    await openListing(user, service);

    await user.click(screen.getByRole("button", { name: "Approve listing" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Admins cannot approve their own listing");
    expect(screen.getByRole("button", { name: "Approve listing" })).toBeInTheDocument();
  });

  it("requires a reason before rejecting and sends it trimmed", async () => {
    const user = userEvent.setup();
    const service = makeService();
    await openListing(user, service);

    const reject = screen.getByRole("button", { name: "Reject listing" });
    expect(reject).toBeDisabled();

    await user.type(screen.getByLabelText(/Reason/), "  Add a clearer photo  ");
    expect(reject).toBeEnabled();
    await user.click(reject);

    await waitFor(() =>
      expect(service.rejectListing).toHaveBeenCalledWith("listing-1", expect.stringContaining("Add a clearer photo")),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(/was rejected/i);
  });

  it("blocks an admin from deciding on their own listing", async () => {
    const user = userEvent.setup();
    const service = makeService();
    await openListing(user, service, "seller-1");

    expect(screen.getByRole("alert")).toHaveTextContent(/your own listing/i);
    expect(screen.getByRole("button", { name: "Approve listing" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject listing" })).toBeDisabled();
  });

  it("shows a load error with a retry action", async () => {
    const user = userEvent.setup();
    const fetchPendingListings = vi
      .fn()
      .mockResolvedValueOnce(fail({ code: "permission_denied", message: "Only admins can open the approval queue." }))
      .mockResolvedValueOnce(ok([listing]));
    const service = makeService({ fetchPendingListings });
    render(<AdminPendingQueue service={service} currentUserId="admin-1" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Only admins can open the approval queue.");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("1 pending listings")).toBeInTheDocument();
  });
});
