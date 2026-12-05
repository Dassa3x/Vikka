/**
 * In-app notifications.
 *
 * Notifications are written by the database when a request changes. The
 * client only reads them and marks them as read.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export type NotificationKind =
  | "request_received"
  | "request_accepted"
  | "request_declined"
  | "request_cancelled"
  | "handover_confirmed"
  | "exchange_completed"
  | "return_reported"
  | "listing_approved"
  | "listing_rejected"
  | "listing_submitted"
  | "listing_removed";

export type AppNotification = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  requestId: string | null;
  listingId: string | null;
  readAt: string | null;
  createdAt: string;
};

type NotificationRow = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  request_id: string | null;
  listing_id: string | null;
  read_at: string | null;
  created_at: string;
};

function notificationError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "P0002"].includes(raw?.code ?? "");
  return fail({
    ...service,
    code: known ? (raw?.code === "42501" ? "permission_denied" : "not_found") : service.code,
    message: known ? (raw?.message ?? fallback) : service.code === "unknown" ? fallback : service.message,
  });
}

export function createNotificationsService(client: SupabaseClient) {
  async function fetchNotifications(unreadOnly = false): Promise<ServiceResult<AppNotification[]>> {
    try {
      const { data, error } = await client.rpc("list_my_notifications", { p_unread_only: unreadOnly });
      if (error) return notificationError(error, "Your notifications could not be loaded.");
      return ok(
        ((data ?? []) as NotificationRow[]).map((row) => ({
          id: row.id,
          kind: row.kind,
          title: row.title,
          body: row.body,
          requestId: row.request_id,
          listingId: row.listing_id,
          readAt: row.read_at,
          createdAt: row.created_at,
        })),
      );
    } catch (error) {
      return notificationError(error, "Your notifications could not be loaded. Please try again.");
    }
  }

  async function fetchUnreadCount(): Promise<ServiceResult<number>> {
    try {
      const { data, error } = await client.rpc("my_unread_notification_count");
      if (error) return notificationError(error, "Your notifications could not be checked.");
      return ok(Number(data ?? 0));
    } catch (error) {
      return notificationError(error, "Your notifications could not be checked. Please try again.");
    }
  }

  async function markRead(notificationId: string): Promise<ServiceResult<{ readAt: string }>> {
    try {
      const { data, error } = await client.rpc("mark_notification_read", { p_notification_id: notificationId });
      if (error) return notificationError(error, "The notification could not be marked as read.");
      return ok({ readAt: (data as { read_at: string }).read_at });
    } catch (error) {
      return notificationError(error, "The notification could not be marked as read. Please try again.");
    }
  }

  async function markAllRead(): Promise<ServiceResult<{ updated: number }>> {
    try {
      const { data, error } = await client.rpc("mark_all_notifications_read");
      if (error) return notificationError(error, "Your notifications could not be marked as read.");
      return ok({ updated: Number((data as { updated?: number })?.updated ?? 0) });
    } catch (error) {
      return notificationError(error, "Your notifications could not be marked as read. Please try again.");
    }
  }

  return { fetchNotifications, fetchUnreadCount, markRead, markAllRead };
}

export type NotificationsService = ReturnType<typeof createNotificationsService>;
