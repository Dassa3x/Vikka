import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsPanel } from "./NotificationsPanel";
import { RatingDialog } from "./RatingDialog";
import type { NotificationsService } from "../services/notifications";
import type { RatingsService } from "../services/ratings";

describe("Community panels", () => {
  it("opens My Listings for a listing-decision notification, not requests", async () => {
    const onListings = vi.fn();
    const service = { fetchNotifications: vi.fn().mockResolvedValue({ data: [{ id: "n1", title: "Listing approved", body: "Camera published", kind: "listing_approved", listingId: "l1", requestId: null, readAt: null, createdAt: new Date().toISOString() }], error: null }), markRead: vi.fn(), markAllRead: vi.fn() };
    render(<NotificationsPanel service={service as unknown as NotificationsService} onOpenListings={onListings} onOpenRequests={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open My Listings" }));
    expect(onListings).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Open requests" })).not.toBeInTheDocument();
  });
  it("opens the admin approval queue for a newly submitted listing notification", async () => {
    const onReviewListing = vi.fn();
    const onOpenListings = vi.fn();
    const service = { fetchNotifications: vi.fn().mockResolvedValue({ data: [{ id: "n2", title: "New listing awaiting review", body: "Laptop bag is waiting for admin review.", kind: "listing_submitted", listingId: "l2", requestId: null, readAt: null, createdAt: new Date().toISOString() }], error: null }), markRead: vi.fn(), markAllRead: vi.fn() };
    render(<NotificationsPanel service={service as unknown as NotificationsService} onReviewListing={onReviewListing} onOpenListings={onOpenListings} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open approval queue" }));
    expect(onReviewListing).toHaveBeenCalledOnce();
    expect(onOpenListings).not.toHaveBeenCalled();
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
it("recovers from rejected rating submission and permits a retry", async () => {
  const submitRating = vi.fn().mockRejectedValue(new Error("private detail"));
  render(<RatingDialog requestId="r1" listingTitle="Camera" otherName="Owner" service={{ submitRating } as unknown as RatingsService} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("radio", { name: "4" }));
  fireEvent.click(screen.getByRole("button", { name: "Save rating" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
  expect(screen.getByRole("button", { name: "Save rating" })).toBeEnabled();
  expect(screen.queryByText("Your rating was saved.")).not.toBeInTheDocument();
});
it("stops loading notifications after an unexpected fetch rejection", async () => {
  const service = { fetchNotifications: vi.fn().mockRejectedValue(new Error("offline")) };
  render(<NotificationsPanel service={service as unknown as NotificationsService} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
  expect(screen.queryByText("Loading your notifications…")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
});
it("deduplicates notification actions until the mutation returns", async () => {
  let resolve!: (result: { data: { id: string }; error: null }) => void;
  const markRead = vi.fn(() => new Promise(r => { resolve = r; }));
  const service = { fetchNotifications: vi.fn().mockResolvedValue({ data: [{ id: "n1", title: "Pending", body: "New request", readAt: null, createdAt: new Date().toISOString() }], error: null }), markRead, markAllRead: vi.fn() };
  render(<NotificationsPanel service={service as unknown as NotificationsService} />);
  const button = await screen.findByRole("button", { name: "Mark as read" });
  fireEvent.click(button); fireEvent.click(button);
  expect(markRead).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ data: { id: "n1" }, error: null }));
});
