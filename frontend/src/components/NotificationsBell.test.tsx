import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppNotification, NotificationsService } from "../services/notifications";
import { NotificationsPanel } from "./NotificationsPanel";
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

const alreadyRead: AppNotification = {
  ...submission,
  id: "notification-read",
  kind: "request_received",
  title: "Earlier notification",
  body: "This was already read.",
  readAt: "2026-12-04T11:00:00.000Z",
};

function createService(initialNotifications: AppNotification[] = [submission]) {
  let notifications = [...initialNotifications];
  return {
    fetchNotifications: vi.fn(async (unreadOnly = false) => ({
      data: notifications.filter((notification) => !unreadOnly || !notification.readAt),
      error: null,
    })),
    fetchUnreadCount: vi.fn(async () => ({
      data: notifications.filter((notification) => !notification.readAt).length,
      error: null,
    })),
    markRead: vi.fn(async (notificationId: string) => {
      const readAt = "2026-12-04T12:05:00.000Z";
      notifications = notifications.map((notification) => notification.id === notificationId ? { ...notification, readAt } : notification);
      return { data: { readAt }, error: null };
    }),
    markAllRead: vi.fn(async () => {
      const updated = notifications.filter((notification) => !notification.readAt).length;
      const readAt = "2026-12-04T12:06:00.000Z";
      notifications = notifications.map((notification) => ({ ...notification, readAt: notification.readAt ?? readAt }));
      return { data: { updated }, error: null };
    }),
    getNotifications: () => notifications,
  };
}

describe("Notifications bell", () => {
  it("previews unread alerts only and opens the approval queue directly", async () => {
    const service = createService([submission, alreadyRead]);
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
    expect(screen.queryByRole("heading", { name: "Earlier notification" })).not.toBeInTheDocument();
    expect(service.fetchNotifications).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole("button", { name: "Open approval queue" }));
    expect(onReviewListing).toHaveBeenCalledOnce();
    expect(onViewAll).not.toHaveBeenCalled();
  });

  it("removes a read alert from the preview but keeps it on the Notifications page", async () => {
    const service = createService([submission, alreadyRead]);
    const onChanged = vi.fn(() => window.dispatchEvent(new Event("vikka:notifications-changed")));
    const view = render(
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
    await waitFor(() => expect(screen.getByText("You’re all caught up.")).toBeInTheDocument());
    expect(onChanged).toHaveBeenCalledOnce();
    expect(service.getNotifications().find((notification) => notification.id === "notification-1")?.readAt).toBeTruthy();

    view.unmount();
    render(<NotificationsPanel service={service as unknown as NotificationsService} />);
    expect(await screen.findByRole("heading", { name: "New listing awaiting review" })).toBeInTheDocument();
    expect(screen.getAllByText("Read")).toHaveLength(2);
    expect(service.fetchNotifications).toHaveBeenLastCalledWith(false);
  });

  it("clears all unread alerts from the preview without deleting them from history", async () => {
    const secondUnread: AppNotification = { ...submission, id: "notification-2", title: "A second alert", kind: "request_received" };
    const service = createService([submission, secondUnread, alreadyRead]);
    const onChanged = vi.fn(() => window.dispatchEvent(new Event("vikka:notifications-changed")));
    render(
      <NotificationsBell
        service={service as unknown as NotificationsService}
        onReviewListing={vi.fn()}
        onViewAll={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    expect(await screen.findByRole("heading", { name: "A second alert" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Clear all unread notifications from this preview" }));

    await waitFor(() => expect(service.markAllRead).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText("You’re all caught up.")).toBeInTheDocument());
    expect(onChanged).toHaveBeenCalledOnce();
    expect(service.getNotifications()).toHaveLength(3);
    expect(service.getNotifications().every((notification) => Boolean(notification.readAt))).toBe(true);

    const allNotifications = await service.fetchNotifications(false);
    expect(allNotifications.data.map((notification) => notification.id)).toEqual(["notification-1", "notification-2", "notification-read"]);
  });
});
