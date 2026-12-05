import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createNotificationsService } from "./notifications";

type RpcResult = { data: unknown; error: unknown };

function makeClient(rpc: (name: string, args: Record<string, unknown>) => RpcResult | Promise<RpcResult>) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return rpc(name, args);
    }),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const dbError = (code: string, message: string) => ({ code, message, details: null, hint: null });

const row = {
  id: "notification-1",
  kind: "request_received",
  title: "New request",
  body: "Someone sent a request for “Desk lamp”.",
  request_id: "request-1",
  listing_id: "listing-1",
  read_at: null,
  created_at: "2026-12-03T08:00:00Z",
};

describe("notifications service", () => {
  it("maps the notifications of the user", async () => {
    const { client, calls } = makeClient(() => ({ data: [row], error: null }));
    const result = await createNotificationsService(client).fetchNotifications();
    expect(calls[0]).toEqual({ name: "list_my_notifications", args: { p_unread_only: false } });
    expect(result.data).toEqual([
      {
        id: "notification-1",
        kind: "request_received",
        title: "New request",
        body: "Someone sent a request for “Desk lamp”.",
        requestId: "request-1",
        listingId: "listing-1",
        readAt: null,
        createdAt: "2026-12-03T08:00:00Z",
      },
    ]);
  });

  it("asks for unread notifications only when requested", async () => {
    const { client, calls } = makeClient(() => ({ data: [], error: null }));
    await createNotificationsService(client).fetchNotifications(true);
    expect(calls[0]).toEqual({ name: "list_my_notifications", args: { p_unread_only: true } });
  });

  it("reads the unread count as a number", async () => {
    const { client, calls } = makeClient(() => ({ data: 3, error: null }));
    const result = await createNotificationsService(client).fetchUnreadCount();
    expect(calls[0]).toEqual({ name: "my_unread_notification_count", args: undefined });
    expect(result.data).toBe(3);
  });

  it("marks one notification and all notifications as read", async () => {
    const { client, calls } = makeClient((name) =>
      name === "mark_notification_read"
        ? { data: { id: "notification-1", read_at: "2026-12-03T09:00:00Z" }, error: null }
        : { data: { updated: 2 }, error: null },
    );
    const service = createNotificationsService(client);

    expect((await service.markRead("notification-1")).data).toEqual({ readAt: "2026-12-03T09:00:00Z" });
    expect((await service.markAllRead()).data).toEqual({ updated: 2 });
    expect(calls).toEqual([
      { name: "mark_notification_read", args: { p_notification_id: "notification-1" } },
      { name: "mark_all_notifications_read", args: undefined },
    ]);
  });

  it("shows the message written by the server for a known refusal", async () => {
    const { client } = makeClient(() => ({ data: null, error: dbError("P0002", "Notification not found") }));
    const result = await createNotificationsService(client).markRead("notification-9");
    expect(result.error?.code).toBe("not_found");
    expect(result.error?.message).toBe("Notification not found");
  });

  it("hides database text for an error the notification functions did not write", async () => {
    const { client } = makeClient(() => ({ data: null, error: dbError("XX000", "internal detail") }));
    const result = await createNotificationsService(client).fetchNotifications();
    expect(result.error?.message).toBe("Your notifications could not be loaded.");
  });
});
