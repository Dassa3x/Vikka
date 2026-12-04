/**
 * Sent and received requests.
 *
 * Owners accept or decline a pending request. The requester may withdraw a
 * pending request at any time; an accepted request can be cancelled by
 * either participant only inside the 24-hour window that starts at
 * acceptance, and the first handover confirmation closes cancellation for
 * good. After acceptance both confirm the handover; for a rental the
 * customer reports the return first and the owner confirms receipt only
 * after checking the item. Contact details (name, email, phone when saved,
 * pickup location) are shared from the moment the request is sent and stop
 * being shared once it is cancelled or declined. Either participant can
 * report a transaction issue on a handed-over or completed request; an admin
 * reviews it and the rental stays unresolved until then.
 */

import { useCallback, useEffect, useState } from "react";
import type { ListingType } from "../services/listings";
import { formatPrice } from "../services/marketplace";
import {
  MAX_CANCELLATION_REASON,
  MAX_ISSUE_DESCRIPTION,
  MAX_ISSUE_REASON,
  REQUEST_ISSUE_STATUS_LABELS,
  REQUEST_STATUS_LABELS,
  canCancelRequest,
  cancellationDeadlineIso,
  formatColomboDateTime,
  type RequestContact,
  type RequestIssue,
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

/** Statuses whose contact details are still shared by the server. */
const CONTACT_STATUSES = ["pending", "accepted", "handed_over", "completed"];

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
  const [issues, setIssues] = useState<Record<string, RequestIssue[]>>({});
  const [issueFor, setIssueFor] = useState<string | null>(null);
  const [issueReason, setIssueReason] = useState("");
  const [issueDescription, setIssueDescription] = useState("");
  const [given, setGiven] = useState<Record<string, number>>({});
  const [ratingFor, setRatingFor] = useState<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadError("");
      const [result, mine, issueList] = await Promise.all([
        direction === "sent"
          ? service.fetchSentRequests()
          : direction === "received"
            ? service.fetchReceivedRequests()
            : service.fetchAllRequests(),
        ratings ? ratings.fetchMyRatings("given") : Promise.resolve(null),
        service.fetchMyRequestIssues(),
      ]);
      if (mine && !mine.error) {
        setGiven(Object.fromEntries(mine.data.map((rating) => [rating.requestId, rating.score])));
      }
      if (issueList && !issueList.error) {
        const byRequest: Record<string, RequestIssue[]> = {};
        for (const issue of issueList.data) {
          (byRequest[issue.requestId] ??= []).push(issue);
        }
        setIssues(byRequest);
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
    setIssueFor(null);
    setIssueReason("");
    setIssueDescription("");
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
          const otherHandoverAt = isRequester
            ? request.ownerHandoverConfirmedAt
            : request.requesterHandoverConfirmedAt;
          const myReturnAt = isRequester ? request.requesterReturnConfirmedAt : request.ownerReturnConfirmedAt;
          const contact = contacts[request.id];

          // The same rules the server enforces in cancel_request; a stale
          // clock only changes what is shown, never what is allowed.
          const handoverStarted =
            request.ownerHandoverConfirmedAt !== null || request.requesterHandoverConfirmedAt !== null;
          const cancelAllowed = canCancelRequest(request, isRequester);
          const deadlineIso = cancellationDeadlineIso(request.decidedAt);

          const myIssues = issues[request.id] ?? [];
          const openIssue = myIssues.find((issue) => issue.status === "open") ?? null;
          const latestIssue = openIssue ? null : (myIssues[0] ?? null);
          const canReportIssue =
            (request.status === "handed_over" || request.status === "completed") && openIssue === null;

          const canConfirmHandover = request.status === "accepted" && hasAgreedTerms && myHandoverAt === null;

          // The agreed return order: the customer reports the return first;
          // the owner confirms receipt only after checking the item, and only
          // when no issue is open on the request.
          const returnOpen = isRent && request.status === "handed_over" && hasAgreedTerms && myReturnAt === null;
          const canReportReturn = returnOpen && isRequester;
          const ownerBlockedByIssue = !isRequester && openIssue !== null;
          const canConfirmReceipt = returnOpen && !isRequester && request.requesterReturnConfirmedAt !== null && !ownerBlockedByIssue;
          const ownerWaitsForReport = returnOpen && !isRequester && request.requesterReturnConfirmedAt === null;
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

                {CONTACT_STATUSES.includes(request.status) && (
                  <p className="request-detail">
                    {contact ? (
                      <>
                        <strong>{isRequester ? "Owner" : "Requester"}:</strong> {contact.fullName}
                        {" · "}
                        <a href={`mailto:${contact.email}`}>{contact.email}</a>
                        {contact.phoneNumber && (
                          <>
                            {" · "}
                            <a href={`tel:${contact.phoneNumber}`}>{contact.phoneNumber}</a>
                            {!contact.phoneVerified && <small> (not verified)</small>}
                          </>
                        )}
                        {contact.pickupLocation && (
                          <>
                            <br />
                            <strong>Pickup:</strong> {contact.pickupLocation}
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        {otherName && (
                          <>
                            <strong>{isRequester ? "Owner" : "Requester"}:</strong> {otherName}
                            {" · "}
                          </>
                        )}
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
                {(request.status === "cancelled" || request.status === "rejected") && (
                  <p className="request-detail helper">
                    Contact details are no longer shared because this request was{" "}
                    {request.status === "cancelled" ? "cancelled" : "declined"}.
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
                    .{" "}
                    {isRequester
                      ? "Report the return once the item is back with you."
                      : "Once the customer reports the return, check the item and confirm receipt."}
                  </p>
                )}
                {request.status === "accepted" && myHandoverAt !== null && (
                  <p className="request-detail helper">
                    You confirmed the handover on {dateTime(myHandoverAt)}. Waiting for the other participant.
                  </p>
                )}
                {request.status === "accepted" && myHandoverAt === null && otherHandoverAt !== null && (
                  <p className="request-detail helper">
                    The other participant confirmed the handover on {dateTime(otherHandoverAt)}. Confirm yours to
                    complete it.
                  </p>
                )}
                {request.status === "accepted" && handoverStarted && (
                  <p className="request-detail helper">
                    The handover has started, so this request can no longer be cancelled.
                  </p>
                )}
                {request.status === "accepted" && !handoverStarted && deadlineIso && (
                  <p className="request-detail helper">
                    {cancelAllowed
                      ? `You can cancel until ${formatColomboDateTime(deadlineIso)} (Sri Lanka time).`
                      : `The 24-hour cancellation window ended on ${formatColomboDateTime(deadlineIso)} (Sri Lanka time).`}
                  </p>
                )}
                {request.status === "handed_over" && isRequester && myReturnAt !== null && (
                  <p className="request-detail helper">
                    You reported the return on {dateTime(myReturnAt)}. The owner will check the item and confirm
                    receipt.
                  </p>
                )}
                {request.status === "handed_over" && !isRequester && ownerWaitsForReport && (
                  <p className="request-detail helper">
                    The customer has not reported the return yet. Check the item first, then confirm receipt.
                  </p>
                )}
                {request.status === "handed_over" && !isRequester && ownerBlockedByIssue && (
                  <p className="request-detail helper">
                    An issue is open on this request. An admin must resolve it before the return can be confirmed.
                  </p>
                )}
                {openIssue && (
                  <p className="request-detail">
                    <span className="badge badge-warning">Issue reported</span>{" "}
                    An admin will review it. The rental stays unresolved until then.
                  </p>
                )}
                {!openIssue && latestIssue && (
                  <p className="request-detail helper">
                    Your issue report was {REQUEST_ISSUE_STATUS_LABELS[latestIssue.status].toLowerCase()}
                    {latestIssue.resolutionNote ? ` — “${latestIssue.resolutionNote}”` : ""}.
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
                {canReportReturn && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void act(request, () => service.confirmReturn(request.id))}
                    disabled={busy}
                  >
                    Report return
                  </button>
                )}
                {canConfirmReceipt && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void act(request, () => service.confirmReturn(request.id))}
                    disabled={busy}
                  >
                    Confirm receipt
                  </button>
                )}
                {ownerWaitsForReport && (
                  <button type="button" className="btn btn-primary" disabled title="The customer has not reported the return yet.">
                    Confirm receipt
                  </button>
                )}
                {ownerBlockedByIssue && (
                  <button type="button" className="btn btn-primary" disabled title="An issue is open on this request.">
                    Confirm receipt
                  </button>
                )}

                {canReportIssue && issueFor !== request.id && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setIssueFor(request.id);
                      setIssueReason("");
                      setIssueDescription("");
                      setActionError("");
                    }}
                    disabled={busy}
                  >
                    Report an issue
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

                {cancelAllowed && cancelFor !== request.id && (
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

              {cancelAllowed && cancelFor === request.id && (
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
                    {request.status === "pending"
                      ? "You can withdraw a pending request at any time. The other participant sees who cancelled and why."
                      : deadlineIso
                        ? `Accepted requests can be cancelled within 24 hours of acceptance, until ${formatColomboDateTime(deadlineIso)} (Sri Lanka time).`
                        : "The other participant sees who cancelled and why."}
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

              {issueFor === request.id && (
                <div className="request-cancel">
                  <label>
                    What went wrong? (required)
                    <textarea
                      value={issueReason}
                      maxLength={MAX_ISSUE_REASON}
                      onChange={(event) => setIssueReason(event.target.value)}
                      placeholder="For example: the item was returned with the wrong accessories"
                    />
                  </label>
                  <label>
                    Details (optional)
                    <textarea
                      value={issueDescription}
                      maxLength={MAX_ISSUE_DESCRIPTION}
                      onChange={(event) => setIssueDescription(event.target.value)}
                      placeholder="What should the admin team know?"
                    />
                  </label>
                  <p className="helper">
                    Reporting an issue does not cancel the request or release the booking. An admin will review
                    it, and the other participant sees that a report exists.
                  </p>
                  <div className="request-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void act(request, () => service.reportRequestIssue(request.id, issueReason, issueDescription))}
                      disabled={busy || issueReason.trim().length < 3}
                    >
                      Send report
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setIssueFor(null);
                        setIssueReason("");
                        setIssueDescription("");
                      }}
                      disabled={busy}
                    >
                      Cancel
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