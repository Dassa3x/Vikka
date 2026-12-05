import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppNotification, NotificationsService } from "../services/notifications";
import { NotificationsBell } from "./NotificationsBell";

const submission: AppNotification = {
  id: "notification-1",
  kind: "listing_submitted",
  title: "New listing awaiting review",
  body: "Laptop bag is waiting for admin review.",
  requestId: null,
  listingId: "listing-1",
  readAt: null,
  createdAt: "2026-12-04T12:00:00.000Z",
};

function createService() {
  return {
    fetchNotifications: vi.fn().mockResolvedValue({ data: [submission], error: null }),
    fetchUnreadCount: vi.fn().mockResolvedValue({ data: 1, error: null }),
    markRead: vi.fn().mockResolvedValue({ data: { readAt: "2026-12-04T12:05:00.000Z" }, error: null }),
    markAllRead: vi.fn().mockResolvedValue({ data: { updated: 1 }, error: null }),
  };
}

describe("Notifications bell", () => {
  it("previews a listing alert from the floating home-page bell and opens the approval queue directly", async () => {
    const service = createService();
    const onReviewListing = vi.fn();
    const onViewAll = vi.fn();
    const { container } = render(
      <NotificationsBell
        service={service as unknown as NotificationsService}
        onReviewListing={onReviewListing}
        onViewAll={onViewAll}
        floating
      />,
    );

    expect(container.querySelector(".notification-bell-wrap")).toHaveClass("notification-bell-floating");
    const trigger = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    fireEvent.click(trigger);

    expect(await screen.findByRole("region", { name: "Recent notifications" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "New listing awaiting review" })).toBeInTheDocument();
    expect(screen.getByText("Laptop bag is waiting for admin review.")).toBeInTheDocument();
    expect(service.fetchNotifications).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: "Open approval queue" }));
    expect(onReviewListing).toHaveBeenCalledOnce();
    expect(onViewAll).not.toHaveBeenCalled();
  });

  it("marks a preview notification as read and refreshes other unread badges", async () => {
    const service = createService();
    const onChanged = vi.fn();
    render(
      <NotificationsBell
        service={service as unknown as NotificationsService}
        onReviewListing={vi.fn()}
        onViewAll={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark as read" }));

    await waitFor(() => expect(service.markRead).toHaveBeenCalledWith("notification-1"));
    expect(onChanged).toHaveBeenCalledOnce();
  });
});
