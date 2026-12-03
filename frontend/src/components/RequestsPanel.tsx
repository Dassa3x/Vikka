/**
 * Sent and received requests.
 *
 * Owners accept or decline a pending request. Either participant can cancel
 * before the handover is confirmed. After acceptance both confirm the
 * handover, and for a rental the return; the status changes once both have.
 * Contact details stay hidden until the request is accepted.
 */

import { useCallback, useEffect, useState } from "react";
import type { ListingType } from "../services/listings";
import { formatPrice } from "../services/marketplace";
import {
  MAX_CANCELLATION_REASON,
  REQUEST_STATUS_LABELS,
  type RequestContact,
  type RequestRecord,
  type RequestsService,
} from "../services/requests";
import type { RatingsService } from "../services/ratings";
import { ErrorBlock, LoadingBlock } from "./Feedback";
import { RatingDialog } from "./RatingDialog";

const STATUS_TONE: Record<string, string> = {
  pending: "warning",
  accepted: "success",
  handed_over: "success",
  completed: "neutral",
  rejected: "danger",
  cancelled: "neutral",
};

const ACCEPTED_STATUSES = ["accepted", "handed_over", "completed"];

function shortDate(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${value}T00:00:00`),
  );
}

function dateTime(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

const amount = (value: number): string => `Rs. ${value.toLocaleString("en-LK", { maximumFractionDigits: 2 })}`;

/** "Rs. 1,500 · 2 days at Rs. 750 / day" for a rental, the amount otherwise. */
function agreedLine(request: RequestRecord): string {
  if (request.requestType !== "rent") {
    return formatPrice({ type: request.requestType, price: request.agreedPrice ?? 0, pricePeriod: null });
  }
  if (request.agreedPrice === null) return "terms recorded";
  const total = amount(request.agreedPrice);
  const daily = request.agreedTerms?.price;
  const days = request.rentalDays;
  if (typeof daily !== "number" || typeof days !== "number") return total;
  const dailyText = formatPrice({ type: "rent", price: daily, pricePeriod: "day" });
  return `${total} · ${days} ${days === 1 ? "day" : "days"} at ${dailyText}`;
}

export function RequestsPanel({
  direction,
  service,
  onChanged,
  onlyType,
  title,
  emptyText,
  currentUserId,
  ratings,
}: {
  /** "all" needs `currentUserId` to tell which requests the user sent. */
  direction: "sent" | "received" | "all";
  service: RequestsService;
  onChanged?: () => void;
  /** Show only one listing type, for example rentals. */
  onlyType?: ListingType;
  title?: string;
  emptyText?: string;
  currentUserId?: string | null;
  /** When given, a completed request can be rated from here. */
  ratings?: RatingsService;
}) {
  const [items, setItems] = useState<RequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelFor, setCancelFor] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [contacts, setContacts] = useState<Record<string, RequestContact>>({});
  const [contactError, setContactError] = useState<Record<string, string>>({});
  const [given, setGiven] = useState<Record<string, number>>({});
  const [ratingFor, setRatingFor] = useState<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadError("");
      const [result, mine] = await Promise.all([
        direction === "sent"
          ? service.fetchSentRequests()
          : direction === "received"
            ? service.fetchReceivedRequests()
            : service.fetchAllRequests(),
        ratings ? ratings.fetchMyRatings("given") : Promise.resolve(null),
      ]);
      if (mine && !mine.error) {
        setGiven(Object.fromEntries(mine.data.map((rating) => [rating.requestId, rating.score])));
      }
      if (result.error) {
        setLoadError(result.error.message);
        if (!silent) setItems([]);
      } else {
        setItems(result.data);
      }
      setLoading(false);
    },
    [direction, service, ratings],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one action and reloads the list so every derived field is current. */
  const act = async (request: RequestRecord, action: () => Promise<{ error: { message: string } | null }>) => {
    if (busyId) return;
    setBusyId(request.id);
    setActionError("");

    const result = await action();

    setBusyId(null);

    if (result.error) {
      setActionError(result.error.message);
      return;
    }

    setCancelFor(null);
    setCancelReason("");
    await load(true);
    onChanged?.();
  };

  const showContact = async (request: RequestRecord) => {
    setContactError((current) => ({ ...current, [request.id]: "" }));
    const result = await service.fetchContactDetails(request.id);
    if (result.error) {
      setContactError((current) => ({ ...current, [request.id]: result.error!.message }));
      return;
    }
    setContacts((current) => ({ ...current, [request.id]: result.data }));
  };

  if (loading) return <LoadingBlock label="Loading your requests…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  const shown = onlyType ? items.filter((request) => request.requestType === onlyType) : items;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{title ?? (direction === "sent" ? "Requests you sent" : "Requests you received")}</h2>
        <button type="button" onClick={() => void load(true)}>
          Refresh
        </button>
      </div>

      {actionError && (
        <p className="error-text" role="alert">
          {actionError}
        </p>
      )}

      {shown.length === 0 ? (
        <p className="request-filter-empty">
          {emptyText ??
            (direction === "sent"
              ? "You have not sent any request yet."
              : "No one has requested one of your listings yet.")}
        </p>
      ) : (
        shown.map((request) => {
          const isRequester =
            direction === "sent" || (direction === "all" && request.requesterId === currentUserId);
          const isRent = request.requestType === "rent";
          const isAccepted = ACCEPTED_STATUSES.includes(request.status);
          const hasAgreedTerms = request.agreedTerms !== null;
          const otherName = isRequester ? request.ownerName : request.requesterName;
          const myHandoverAt = isRequester
            ? request.requesterHandoverConfirmedAt
            : request.ownerHandoverConfirmedAt;
          const myReturnAt = isRequester ? request.requesterReturnConfirmedAt : request.ownerReturnConfirmedAt;
          const contact = contacts[request.id];

          const canCancel =
            (isRequester && (request.status === "pending" || request.status === "accepted")) ||
            (!isRequester && request.status === "accepted");
          const canConfirmHandover = request.status === "accepted" && hasAgreedTerms && myHandoverAt === null;
          const canConfirmReturn =
            isRent && request.status === "handed_over" && hasAgreedTerms && myReturnAt === null;
          const busy = busyId === request.id;

          return (
            <div className="request-card" key={request.id}>
              <div>
                <span className={`badge badge-${STATUS_TONE[request.status] ?? "neutral"}`}>
                  {REQUEST_STATUS_LABELS[request.status]}
                </span>
                {request.isOverdue && <span className="badge badge-danger">Overdue</span>}
                <h3>{request.listingTitle}</h3>
                <p>
                  {isRent && request.startDate && request.endDate
                    ? `Rental · ${shortDate(request.startDate)} – ${shortDate(request.endDate)}`
                    : `${request.requestType[0].toUpperCase()}${request.requestType.slice(1)} request`}
                  {request.listingLocation ? ` · ${request.listingLocation}` : ""}
                </p>
                {request.message && <small>“{request.message}”</small>}
                {request.decisionNote && <small>Owner’s note: “{request.decisionNote}”</small>}

                {isAccepted && hasAgreedTerms && (
                  <p className="request-detail">
                    <strong>Agreed:</strong> {agreedLine(request)}
                    {isRent && request.status === "accepted" && " · these dates are booked for this request"}
                  </p>
                )}
                {isAccepted && !hasAgreedTerms && (
                  <p className="request-detail">
                    This request was accepted before the agreed terms were recorded. Cancel it and send a new
                    request to continue.
                  </p>
                )}

                {isAccepted && otherName && (
                  <p className="request-detail">
                    <strong>{isRequester ? "Owner" : "Requester"}:</strong> {otherName}
                    {contact ? (
                      <>
                        {" · "}
                        <a href={`mailto:${contact.email}`}>{contact.email}</a>
                      </>
                    ) : (
                      <>
                        {" · "}
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => void showContact(request)}
                          disabled={busy}
                        >
                          Show contact details
                        </button>
                      </>
                    )}
                  </p>
                )}
                {contactError[request.id] && (
                  <p className="error-text" role="alert">
                    {contactError[request.id]}
                  </p>
                )}

                {request.isOverdue && request.endDate && (
                  <p className="request-detail error-text">
                    The return was due on {shortDate(request.endDate)}
                    {request.daysOverdue
                      ? ` — ${request.daysOverdue} ${request.daysOverdue === 1 ? "day" : "days"} ago`
                      : ""}
                    . Confirm the return once the item is back.
                  </p>
                )}
                {request.status === "accepted" && myHandoverAt !== null && (
                  <p className="request-detail helper">
                    You confirmed the handover on {dateTime(myHandoverAt)}. Waiting for the other participant.
                  </p>
                )}
                {request.status === "handed_over" && myReturnAt !== null && (
                  <p className="request-detail helper">
                    You confirmed the return on {dateTime(myReturnAt)}. Waiting for the other participant.
                  </p>
                )}
                {request.status === "completed" && request.completedAt && (
                  <p className="request-detail helper">Completed on {dateTime(request.completedAt)}.</p>
                )}
                {request.status === "cancelled" && (
                  <p className="request-detail helper">
                    Cancelled on {dateTime(request.cancelledAt)}
                    {request.cancelledBy
                      ? request.cancelledBy === (isRequester ? request.requesterId : request.ownerId)
                        ? " by you"
                        : " by the other participant"
                      : ""}
                    .
                    {request.cancellationReason ? ` Reason: “${request.cancellationReason}”` : ""}
                  </p>
                )}
              </div>

              <div className="request-actions">
                {!isRequester && request.status === "pending" && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void act(request, () => service.respondToRequest(request.id, "accepted"))}
                      disabled={busy}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void act(request, () => service.respondToRequest(request.id, "rejected"))}
                      disabled={busy}
                    >
                      Decline
                    </button>
                  </>
                )}

                {canConfirmHandover && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void act(request, () => service.confirmHandover(request.id))}
                    disabled={busy}
                  >
                    Confirm handover
                  </button>
                )}
                {canConfirmReturn && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void act(request, () => service.confirmReturn(request.id))}
                    disabled={busy}
                  >
                    Confirm return
                  </button>
                )}

                {ratings && request.status === "completed" && given[request.id] === undefined && ratingFor !== request.id && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setRatingFor(request.id);
                      setActionError("");
                    }}
                    disabled={busy}
                  >
                    Leave a rating
                  </button>
                )}
                {ratings && given[request.id] !== undefined && (
                  <span className="request-detail helper">You rated this exchange {given[request.id]} / 5.</span>
                )}

                {canCancel && cancelFor !== request.id && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setCancelFor(request.id);
                      setCancelReason("");
                      setActionError("");
                    }}
                    disabled={busy}
                  >
                    {request.status === "pending" ? "Cancel request" : "Cancel accepted request"}
                  </button>
                )}
              </div>

              {ratings && ratingFor === request.id && (
                <RatingDialog
                  requestId={request.id}
                  listingTitle={request.listingTitle}
                  otherName={otherName ?? ""}
                  service={ratings}
                  onClose={() => setRatingFor(null)}
                  onSaved={(score) => setGiven((current) => ({ ...current, [request.id]: score }))}
                />
              )}

              {canCancel && cancelFor === request.id && (
                <div className="request-cancel">
                  <label>
                    Reason for cancelling (optional)
                    <textarea
                      value={cancelReason}
                      maxLength={MAX_CANCELLATION_REASON}
                      onChange={(event) => setCancelReason(event.target.value)}
                      placeholder="Let the other participant know why."
                    />
                  </label>
                  <p className="helper">
                    The cancellation rules are pending confirmation. The other participant sees who cancelled and
                    why.
                  </p>
                  <div className="request-actions">
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void act(request, () => service.cancelRequest(request.id, cancelReason))}
                      disabled={busy}
                    >
                      Confirm cancellation
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setCancelFor(null);
                        setCancelReason("");
                      }}
                      disabled={busy}
                    >
                      Keep request
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}
