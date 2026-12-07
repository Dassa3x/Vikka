import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdminPendingQueue } from "./AdminPendingQueue";
import type { ModerationService, PendingListing } from "../services/moderation";
import { fail, ok } from "../services/types";

const listing: PendingListing = {
  id: "listing-1",
  sellerId: "seller-1",
  sellerName: "Mira Fernando",
  title: "Scientific calculator",
  description: "Used for one semester.",
  type: "sell",
  typeLabel: "Sell",
  price: 4500,
  pricePeriod: null,
  estimatedItemValue: null,
  listingFeeAmount: 225,
  listingFeeBasis: 4500,
  listingFeeCurrency: "LKR",
  listingFeeStatus: "fee_due",
  location: "Malabe",
  condition: "Good",
  categoryId: 1,
  categoryName: "Calculators",
  guaranteeOptions: ["Return in same condition"],
  createdAt: new Date().toISOString(),
  photos: [{ id: "photo-1", url: "https://photos.test/one.png", sortOrder: 0 }],
  photosFailed: false,
};

const queue = (listings: PendingListing[], photoError: { code: string; message: string } | null = null) =>
  ok({ listings, photoError });

function makeService(overrides: Partial<ModerationService> = {}): ModerationService {
  return {
    fetchPendingListings: vi.fn(async () => queue([listing])),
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
    expect(screen.getByText("Submitted by")).toBeInTheDocument();
    expect(screen.getByText("Mira Fernando")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Description" })).toBeInTheDocument();
    expect(screen.getByText("Details provided by the seller about this item.")).toBeInTheDocument();
    expect(screen.getByText("Used for one semester.")).toBeInTheDocument();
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
      .mockResolvedValueOnce(queue([listing]));
    const service = makeService({ fetchPendingListings });
    render(<AdminPendingQueue service={service} currentUserId="admin-1" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Only admins can open the approval queue.");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("1 pending listings")).toBeInTheDocument();
  });

  it("keeps the listings and says so when the photos could not be loaded", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchPendingListings: vi.fn(async () =>
        queue(
          [{ ...listing, photos: [], photosFailed: true }],
          { code: "photo_urls_failed", message: "Photos are temporarily unavailable." },
        ),
      ),
    });
    render(<AdminPendingQueue service={service} currentUserId="admin-1" />);

    expect(await screen.findByText("1 pending listings")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/Photos are temporarily unavailable/);
    expect(screen.getByText("Photo unavailable")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Scientific calculator/ }));

    // Not "submitted without photos", and no decision until the photos are seen.
    expect(screen.queryByText("This listing was submitted without photos.")).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert").some((alert) => /cannot be reviewed yet/.test(alert.textContent ?? ""))).toBe(true);
    expect(screen.getByRole("button", { name: "Approve listing" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject listing" })).toBeDisabled();
  });

  it("still reports a listing that really has no photos", async () => {
    const user = userEvent.setup();
    const service = makeService({
      fetchPendingListings: vi.fn(async () => queue([{ ...listing, photos: [], photosFailed: false }])),
    });
    await openListing(user, service);

    expect(screen.getByText("This listing was submitted without photos.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve listing" })).toBeEnabled();
  });
});
it("does not remove a listing or show approval after an unexpected rejection", async () => {
  const user = userEvent.setup();
  const service = makeService({ approveListing: vi.fn().mockRejectedValue(new Error("transport failure")) });
  await openListing(user, service);
  await user.click(screen.getByRole("button", { name: "Approve listing" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
  expect(screen.getByRole("button", { name: "Approve listing" })).toBeEnabled();
  expect(screen.queryByText(/is approved and now visible/)).not.toBeInTheDocument();
});
