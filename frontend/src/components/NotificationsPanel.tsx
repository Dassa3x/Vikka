/**
 * In-app notifications.
 *
 * The list is read from the database, where the request trigger wrote it.
 * Marking as read is a database write; nothing is shown as read unless the
 * server confirmed it.
 */

import { useCallback, useEffect, useState } from "react";
import type { AppNotification, NotificationsService } from "../services/notifications";
import { ErrorBlock, LoadingBlock } from "./Feedback";

function dateTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function NotificationsPanel({
  service,
  onChanged,
  onOpenRequests,
  onOpenListings,
}: {
  service: NotificationsService;
  onChanged?: () => void;
  onOpenRequests?: () => void;
  onOpenListings?: () => void;
}) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const result = await service.fetchNotifications(unreadOnly);
    if (result.error) {
      setLoadError(result.error.message);
      setItems([]);
    } else {
      setItems(result.data);
    }
    setLoading(false);
  }, [service, unreadOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (notification: AppNotification) => {
    if (busy) return;
    setBusy(true);
    setActionError("");
    const result = await service.markRead(notification.id);
    setBusy(false);
    if (result.error) {
      setActionError(result.error.message);
      return;
    }
    await load();
    onChanged?.();
  };

  const markAllRead = async () => {
    if (busy) return;
    setBusy(true);
    setActionError("");
    const result = await service.markAllRead();
    setBusy(false);
    if (result.error) {
      setActionError(result.error.message);
      return;
    }
    await load();
    onChanged?.();
  };

  if (loading) return <LoadingBlock label="Loading your notifications…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Notifications</h2>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      <div className="filter-tabs">
        <button type="button" className={!unreadOnly ? "active" : ""} onClick={() => setUnreadOnly(false)}>
          All
        </button>
        <button type="button" className={unreadOnly ? "active" : ""} onClick={() => setUnreadOnly(true)}>
          Unread
        </button>
        <button type="button" onClick={() => void markAllRead()} disabled={busy || !items.some((item) => !item.readAt)}>
          Mark all as read
        </button>
      </div>

      <p className="helper">
        Notifications are written when a request changes or an admin reviews a listing. Overdue rentals are shown on the request itself, not here.
      </p>

      {actionError && (
        <p className="error-text" role="alert">
          {actionError}
        </p>
      )}

      {items.length === 0 ? (
        <p className="request-filter-empty">
          {unreadOnly ? "You have no unread notification." : "You have no notification yet."}
        </p>
      ) : (
        items.map((notification) => (
          <div className={`request-card${notification.readAt ? "" : " is-unread"}`} key={notification.id}>
            <div>
              <span className={`badge badge-${notification.readAt ? "neutral" : "warning"}`}>
                {notification.readAt ? "Read" : "Unread"}
              </span>
              <h3>{notification.title}</h3>
              <p>{notification.body}</p>
              <small>{dateTime(notification.createdAt)}</small>
            </div>
            <div className="request-actions">
              {!notification.readAt && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void markRead(notification)}
                  disabled={busy}
                >
                  Mark as read
                </button>
              )}
              {onOpenListings && notification.listingId && !notification.requestId && <button type="button" className="btn btn-secondary" onClick={onOpenListings}>Open My Listings</button>}
              {onOpenRequests && notification.requestId && (
                <button type="button" className="btn btn-secondary" onClick={onOpenRequests}>
                  Open requests
                </button>
              )}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
