/**
 * Sent and received requests (Minura's service, wired by Dasun).
 *
 * Owners can accept or decline a pending request; requesters can cancel their
 * own pending request. An accepted rental is not a confirmed booking yet.
 */

import { useCallback, useEffect, useState } from "react";
import {
  REQUEST_STATUS_LABELS,
  type RequestRecord,
  type RequestsService,
} from "../services/requests";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const STATUS_TONE: Record<string, string> = {
  pending: "warning",
  accepted: "success",
  rejected: "danger",
  cancelled: "neutral",
};

function shortDate(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${value}T00:00:00`),
  );
}

export function RequestsPanel({
  direction,
  service,
  onChanged,
}: {
  direction: "sent" | "received";
  service: RequestsService;
  onChanged?: () => void;
}) {
  const [items, setItems] = useState<RequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const result =
      direction === "sent" ? await service.fetchSentRequests() : await service.fetchReceivedRequests();
    if (result.error) {
      setLoadError(result.error.message);
      setItems([]);
    } else {
      setItems(result.data);
    }
    setLoading(false);
  }, [direction, service]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (request: RequestRecord, action: "accepted" | "rejected" | "cancelled") => {
    if (busyId) return;
    setBusyId(request.id);
    setActionError("");

    const result =
      action === "cancelled"
        ? await service.cancelRequest(request.id)
        : await service.respondToRequest(request.id, action);

    setBusyId(null);

    if (result.error) {
      setActionError(result.error.message);
      return;
    }

    setItems((current) =>
      current.map((item) =>
        item.id === request.id
          ? { ...item, status: result.data.status, decidedAt: new Date().toISOString() }
          : item,
      ),
    );
    onChanged?.();
  };

  if (loading) return <LoadingBlock label="Loading your requests…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{direction === "sent" ? "Requests you sent" : "Requests you received"}</h2>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {actionError && (
        <p className="error-text" role="alert">
          {actionError}
        </p>
      )}

      {items.length === 0 ? (
        <p className="request-filter-empty">
          {direction === "sent"
            ? "You have not sent any request yet."
            : "No one has requested one of your listings yet."}
        </p>
      ) : (
        items.map((request) => (
          <div className="request-card" key={request.id}>
            <div>
              <span className={`badge badge-${STATUS_TONE[request.status] ?? "neutral"}`}>
                {REQUEST_STATUS_LABELS[request.status]}
              </span>
              <h3>{request.listingTitle}</h3>
              <p>
                {request.requestType === "rent" && request.startDate && request.endDate
                  ? `Rental · ${shortDate(request.startDate)} – ${shortDate(request.endDate)}`
                  : `${request.requestType[0].toUpperCase()}${request.requestType.slice(1)} request`}
                {" · "}
                {request.listingLocation}
              </p>
              {request.message && <small>“{request.message}”</small>}
              {request.decisionNote && <small>Owner’s note: “{request.decisionNote}”</small>}
              {request.status === "accepted" && request.requestType === "rent" && (
                <small>
                  Not a confirmed booking yet: date overlap protection arrives with the next release.
                </small>
              )}
            </div>

            <div className="request-actions">
              {direction === "received" && request.status === "pending" && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void act(request, "accepted")}
                    disabled={busyId === request.id}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void act(request, "rejected")}
                    disabled={busyId === request.id}
                  >
                    Decline
                  </button>
                </>
              )}
              {direction === "sent" && request.status === "pending" && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void act(request, "cancelled")}
                  disabled={busyId === request.id}
                >
                  Cancel request
                </button>
              )}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
