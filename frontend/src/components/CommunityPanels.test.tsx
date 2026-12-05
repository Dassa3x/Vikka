import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsPanel } from "./NotificationsPanel";
import { RatingDialog } from "./RatingDialog";
import type { NotificationsService } from "../services/notifications";
import type { RatingsService } from "../services/ratings";

describe("Community panels", () => {
  it("opens My Listings for a listing-review notification, not requests", async () => {
    const onListings = vi.fn();
    const service = { fetchNotifications: vi.fn().mockResolvedValue({ data: [{ id: "n1", title: "Listing approved", body: "Camera published", kind: "listing_approved", listingId: "l1", requestId: null, readAt: null, createdAt: new Date().toISOString() }], error: null }), markRead: vi.fn(), markAllRead: vi.fn() };
    render(<NotificationsPanel service={service as unknown as NotificationsService} onOpenListings={onListings} onOpenRequests={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open My Listings" }));
    expect(onListings).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Open requests" })).not.toBeInTheDocument();
  });
  it("shows failed notification writes without calling onChanged", async () => {
    const onChanged = vi.fn();
    const service = { fetchNotifications: vi.fn().mockResolvedValue({ data: [{ id: "n1", title: "Request", body: "New request", readAt: null, createdAt: new Date().toISOString() }], error: null }), markRead: vi.fn().mockResolvedValue({ data: null, error: { message: "Write failed" } }), markAllRead: vi.fn() };
    render(<NotificationsPanel service={service as unknown as NotificationsService} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Write failed");
    expect(onChanged).not.toHaveBeenCalled();
  });
  it("saves the selected rating only after server confirmation", async () => {
    const submitRating = vi.fn().mockResolvedValue({ data: { score: 5 }, error: null });
    render(<RatingDialog requestId="r1" listingTitle="Camera" otherName="Owner" service={{ submitRating } as unknown as RatingsService} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Save rating" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "5" }));
    fireEvent.click(screen.getByRole("button", { name: "Save rating" }));
    await waitFor(() => expect(submitRating).toHaveBeenCalledWith("r1", 5, ""));
    expect(await screen.findByRole("status")).toHaveTextContent("Your rating was saved");
  });
  it("shows duplicate-rating refusal without a fake saved message", async () => {
    const submitRating = vi.fn().mockResolvedValue({ data: null, error: { message: "Already rated" } });
    render(<RatingDialog requestId="r1" listingTitle="Camera" otherName="Owner" service={{ submitRating } as unknown as RatingsService} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: "4" }));
    fireEvent.click(screen.getByRole("button", { name: "Save rating" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Already rated");
    expect(screen.queryByText("Your rating was saved.")).not.toBeInTheDocument();
  });
});
