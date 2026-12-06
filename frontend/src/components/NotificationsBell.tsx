import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { safeServiceCall } from "../lib/safe-service-call";
import type { AppNotification, NotificationsService } from "../services/notifications";

const PREVIEW_LIMIT = 5;

function formatCreatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function NotificationsBell({
  service,
  onReviewListing,
  onViewAll,
  onChanged,
  floating = false,
}: {
  service: NotificationsService;
  onReviewListing: () => void;
  onViewAll: () => void;
  onChanged?: () => void;
  floating?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const countRequestVersion = useRef(0);
  const previewRequestVersion = useRef(0);
  const openRef = useRef(false);
  const actionLock = useRef(false);
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearBusy, setClearBusy] = useState(false);

  const loadUnreadCount = useCallback(async () => {
    const version = ++countRequestVersion.current;
    const result = await safeServiceCall(() => service.fetchUnreadCount());
    if (version !== countRequestVersion.current) return;
    setUnreadCount(result.error ? null : result.data);
  }, [service]);

  const loadPreview = useCallback(async () => {
    const version = ++previewRequestVersion.current;
    setLoading(true);
    setLoadError("");
    const result = await safeServiceCall(() => service.fetchNotifications(true));
    if (version !== previewRequestVersion.current) return;
    if (result.error) {
      setLoadError(result.error.message);
      setItems([]);
    } else {
      setItems(result.data);
      setPreviewLoaded(true);
    }
    setLoading(false);
  }, [service]);

  useEffect(() => {
    void loadUnreadCount();
    const timer = window.setInterval(() => void loadUnreadCount(), 30_000);
    const refresh = () => {
      void loadUnreadCount();
      if (openRef.current) void loadPreview();
    };
    window.addEventListener("vikka:notifications-changed", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("vikka:notifications-changed", refresh);
      countRequestVersion.current++;
    };
  }, [loadPreview, loadUnreadCount]);

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      previewRequestVersion.current++;
      return;
    }
    void loadUnreadCount();
    void loadPreview();
    return () => { previewRequestVersion.current++; };
  }, [loadPreview, loadUnreadCount, open]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  const markRead = async (notification: AppNotification) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(notification.id);
    setActionError("");
    const result = await safeServiceCall(() => service.markRead(notification.id));
    actionLock.current = false;
    setBusyId(null);
    if (result.error) {
      setActionError(result.error.message);
      return;
    }
    if (onChanged) onChanged();
    else {
      void loadUnreadCount();
      void loadPreview();
    }
  };

  const clearUnread = async () => {
    if (actionLock.current) return;
    actionLock.current = true;
    setClearBusy(true);
    setActionError("");
    const result = await safeServiceCall(() => service.markAllRead());
    actionLock.current = false;
    setClearBusy(false);
    if (result.error) {
      setActionError(result.error.message);
      return;
    }
    if (onChanged) onChanged();
    else {
      void loadUnreadCount();
      void loadPreview();
    }
  };

  const countLabel = unreadCount === null ? "Notifications" : `Notifications, ${unreadCount} unread`;
  const hasUnreadNotifications = (unreadCount ?? 0) > 0 || items.some((item) => !item.readAt);
  const preview = items.slice(0, PREVIEW_LIMIT);

  return (
    <div ref={rootRef} className={`notification-bell-wrap${floating ? " notification-bell-floating" : ""}`} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className="notification-bell-trigger"
        aria-label={countLabel}
        aria-expanded={open}
        aria-controls="home-notifications-popover"
        onClick={() => setOpen((current) => !current)}
      >
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M10 21h4" />
        </svg>
        {unreadCount !== null && unreadCount > 0 && (
          <span className="notification-bell-count" aria-hidden="true">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id="home-notifications-popover"
          className="notification-bell-popover"
          aria-label="Recent notifications"
          role="region"
        >
          <div className="notification-bell-heading">
            <h2>Notifications</h2>
            <div className="notification-bell-heading-actions">
              {unreadCount !== null && <span>{unreadCount} unread</span>}
              {hasUnreadNotifications && <button
                type="button"
                className="notification-bell-clear"
                aria-label="Clear all unread notifications from this preview"
                title="Marks them as read. They remain on your Notifications page."
                onClick={() => void clearUnread()}
                disabled={loading || clearBusy || busyId !== null}
              >
                {clearBusy ? "Clearing…" : "Clear all"}
              </button>}
            </div>
          </div>

          {actionError && <p className="notification-bell-error" role="alert">{actionError}</p>}
          {loading ? (
            <p className="notification-bell-message" role="status">Loading notifications…</p>
          ) : loadError ? (
            <div className="notification-bell-message">
              <p className="notification-bell-error" role="alert">{loadError}</p>
              <button type="button" onClick={() => { void loadUnreadCount(); void loadPreview(); }}>Try again</button>
            </div>
          ) : preview.length === 0 && previewLoaded ? (
            <p className="notification-bell-message">You’re all caught up.</p>
          ) : (
            <ul className="notification-bell-list" aria-live="polite">
              {preview.map((notification) => (
                <li key={notification.id} className={`notification-bell-item${notification.readAt ? "" : " is-unread"}`}>
                  <div className="notification-bell-item-heading">
                    <h3>{notification.title}</h3>
                    {!notification.readAt && <span className="notification-bell-unread-label">Unread</span>}
                  </div>
                  <p>{notification.body}</p>
                  <time dateTime={notification.createdAt}>{formatCreatedAt(notification.createdAt)}</time>
                  <div className="notification-bell-item-actions">
                    {notification.kind === "listing_submitted" && (
                      <button type="button" onClick={() => { setOpen(false); onReviewListing(); }}>
                        Open approval queue
                      </button>
                    )}
                    {!notification.readAt && (
                      <button type="button" onClick={() => void markRead(notification)} disabled={busyId !== null || clearBusy}>
                        {busyId === notification.id ? "Saving…" : "Mark as read"}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            className="notification-bell-view-all"
            onClick={() => { setOpen(false); onViewAll(); }}
          >
            View all notifications
          </button>
        </section>
      )}
    </div>
  );
}
