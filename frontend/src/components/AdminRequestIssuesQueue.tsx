import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Admin queue for transaction-issue reports.
 *
 * The row itself is the audit record: who reported, why, who closed it and
 * when. A closed report cannot be decided again - the function returns its
 * current state instead. The decision is the outcome of the review; it
 * completes nothing by itself. The participants continue the transaction
 * (for example the owner confirms the return) or stop it through the normal
 * request actions.
 */

import { useRef, useCallback, useEffect, useState } from "react";
import {
  MAX_ISSUE_DESCRIPTION,
  REQUEST_ISSUE_STATUS_LABELS,
  REQUEST_ISSUE_TYPE_LABELS,
  type AdminRequestIssue,
  type AdminRequestIssueContext,
  type RequestIssueStatus,
  type RequestsService,
} from "../services/requests";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const FILTERS: Array<{ value: RequestIssueStatus | "all"; label: string }> = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
  { value: "all", label: "All" },
];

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



export function AdminRequestIssuesQueue({ service }: { service: RequestsService }) {
  const [filter, setFilter] = useState<RequestIssueStatus | "all">("open");
  const [items, setItems] = useState<AdminRequestIssue[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const actionLock = useRef(false);
  const [decisionReasons, setDecisionReasons] = useState<Record<string, string>>({});
  const [contextFor, setContextFor] = useState<string | null>(null);
  const [context, setContext] = useState<AdminRequestIssueContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState("");
  const contextLoadVersion = useRef(0);

  const loadVersion = useRef(0);
  const load = useCallback(
    async (silent = false) => {
      const version = ++loadVersion.current;
      if (!silent) setLoading(true);
      setLoadError("");
      const result = await safeServiceCall(() => service.fetchAdminRequestIssues(filter));
      if (version !== loadVersion.current) return;
    if (result.error) {
        setLoadError(result.error.message);
        if (!silent) setItems([]);
      } else {
        setItems(result.data);
      }
      setLoading(false);
    },
    [filter, service],
  );

  useEffect(() => {
    void load();
    return () => { loadVersion.current++; };
  }, [load]);

  const toggleContext = async (issue: AdminRequestIssue) => {
    const version = ++contextLoadVersion.current;
    if (contextFor === issue.id) {
      setContextFor(null);
      setContext(null);
      setContextError("");
      setContextLoading(false);
      return;
    }
    setContextFor(issue.id);
    setContext(null);
    setContextError("");
    setContextLoading(true);
    const result = await safeServiceCall(() => service.fetchAdminRequestIssueContext(issue.id));
    if (version !== contextLoadVersion.current) return;
    if (result.error) setContextError(result.error.message);
    else setContext(result.data);
    setContextLoading(false);
  };

  const decide = async (issue: AdminRequestIssue, decision: "resolved" | "dismissed") => {
    const reason = (decisionReasons[issue.id] ?? "").trim();
    if (reason.length < 3 || reason.length > MAX_ISSUE_DESCRIPTION) {
      setActionError("Enter a resolution reason of 3–2000 characters before closing the issue.");
      return;
    }
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(issue.id);
    setActionError("");
    const result = await safeServiceCall(() => service.resolveAdminRequestIssue(issue.id, decision, reason));
    if (result.error) {
      actionLock.current = false; setBusyId(null);
      setActionError(result.error.message);
      return;
    }
    setDecisionReasons(current => { const next = { ...current }; delete next[issue.id]; return next; });
    await load(true);
    actionLock.current = false; setBusyId(null);
  };

  if (loading) return <LoadingBlock label="Loading transaction issues…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Transaction issues</h2>
        <button type="button" onClick={() => void load(true)}>
          Refresh
        </button>
      </div>

      <div className="filter-tabs">
        {FILTERS.map((option) => (
          <button
            type="button"
            key={option.value}
            className={filter === option.value ? "active" : ""}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {actionError && (
        <p className="error-text" role="alert">
          {actionError}
        </p>
      )}

      {items.length === 0 ? (
        <p className="request-filter-empty">No issue reports match this filter.</p>
      ) : (
        items.map((issue) => {
          const busy = busyId === issue.id;
          const currentContext = contextFor === issue.id ? context : null;
          const decisionReason = decisionReasons[issue.id] ?? "";
          return (
            <article className="request-card" key={issue.id}>
              <div>
                <span className={`badge badge-${issue.status === "open" ? "warning" : "neutral"}`}>
                  {REQUEST_ISSUE_STATUS_LABELS[issue.status]}
                </span>
                <h3>{issue.listingTitle}</h3>
                <p>
                  <strong>{REQUEST_ISSUE_TYPE_LABELS[issue.issueType]}</strong> · {issue.requestType === "rent" ? "Rental" : "Request"} · {issue.requestStatus} · reported {dateTime(issue.reportedAt)}
                </p>
                <p className="request-detail">
                  <strong>Reported by:</strong> {issue.reporterName ?? "Unknown"} ({issue.reporterRole}) ·{" "}
                  <strong>Other participant:</strong> {issue.otherParticipantName ?? "Unknown"}
                </p>
                <p className="request-detail"><strong>Statement:</strong> {issue.reason}</p>
                {issue.description && <small>“{issue.description}”</small>}
                {issue.status !== "open" && (
                  <p className="request-detail helper">
                    Closed on {dateTime(issue.resolvedAt)}
                    {issue.resolutionNote ? ` · Decision reason: “${issue.resolutionNote}”` : ""}
                  </p>
                )}
              </div>

              <div className="request-actions">
                <button type="button" className="btn btn-secondary" onClick={() => void toggleContext(issue)} disabled={busy}>
                  {contextFor === issue.id ? "Hide transaction history" : "Review transaction history & statements"}
                </button>
              </div>

              {contextFor === issue.id && (
                <section className="request-cancel admin-report-evidence" aria-label="Transaction history and participant statements">
                  <h4>Transaction history and participant statements</h4>
                  {contextLoading && <LoadingBlock label="Loading transaction history…" />}
                  {contextError && <p className="error-text" role="alert">{contextError}</p>}
                  {currentContext && (
                    <>
                      <p><strong>Request:</strong> {currentContext.request.id} · {currentContext.request.status}</p>
                      <p><strong>Participants:</strong> {currentContext.request.requesterName} (requester) · {currentContext.request.ownerName} (owner)</p>
                      <p><strong>Created:</strong> {dateTime(currentContext.request.createdAt)}
                        {currentContext.request.decidedAt ? ` · Accepted/decided: ${dateTime(currentContext.request.decidedAt)}` : ""}
                        {currentContext.request.handedOverAt ? ` · Handed over: ${dateTime(currentContext.request.handedOverAt)}` : ""}
                        {currentContext.request.completedAt ? ` · Completed: ${dateTime(currentContext.request.completedAt)}` : ""}
                        {currentContext.request.cancelledAt ? ` · Cancelled: ${dateTime(currentContext.request.cancelledAt)}` : ""}
                      </p>
                      {currentContext.request.startDate && <p><strong>Rental dates:</strong> {currentContext.request.startDate} – {currentContext.request.endDate}</p>}
                      {currentContext.request.selectedGuarantee && <p><strong>Selected guarantee:</strong> {currentContext.request.selectedGuarantee}</p>}
                      {currentContext.request.agreedPrice !== null && <p><strong>Agreed amount:</strong> Rs. {currentContext.request.agreedPrice.toLocaleString("en-LK")}{currentContext.request.rentalDays ? ` · ${currentContext.request.rentalDays} days` : ""}</p>}
                      {currentContext.request.message && <p><strong>Request message:</strong> {currentContext.request.message}</p>}
                      {currentContext.request.decisionNote && <p><strong>Owner decision note:</strong> {currentContext.request.decisionNote}</p>}
                      {currentContext.request.cancellationReason && <p><strong>Cancellation reason:</strong> {currentContext.request.cancellationReason}</p>}
                      <h5>Statements ({currentContext.statements.length})</h5>
                      {currentContext.statements.length === 0 && <p>No participant statements are attached to this request.</p>}
                      {currentContext.statements.map(statement => (
                        <article className="panel" key={statement.id}>
                          <p><strong>{statement.reporterName}</strong> ({statement.reporterRole}) · {REQUEST_ISSUE_TYPE_LABELS[statement.issueType]} · {dateTime(statement.reportedAt)}</p>
                          <p><strong>Statement:</strong> {statement.reason}</p>
                          {statement.description && <p style={{ whiteSpace: "pre-wrap" }}>{statement.description}</p>}
                          <p><strong>Status:</strong> {REQUEST_ISSUE_STATUS_LABELS[statement.status]}</p>
                          {statement.resolutionNote && <p><strong>Decision reason:</strong> {statement.resolutionNote}</p>}
                        </article>
                      ))}
                    </>
                  )}
                </section>
              )}

              {issue.status === "open" && (
                <section className="request-cancel" aria-label="Resolve or dismiss this issue">
                  <label>
                    Decision reason (required for either outcome)
                    <textarea
                      value={decisionReason}
                      maxLength={MAX_ISSUE_DESCRIPTION}
                      onChange={event => setDecisionReasons(current => ({ ...current, [issue.id]: event.target.value }))}
                      placeholder="Record what the review found and why this issue is resolved or dismissed."
                      disabled={busy}
                    />
                  </label>
                  <div className="request-actions">
                    <button type="button" className="btn btn-primary" onClick={() => void decide(issue, "resolved")} disabled={busy || decisionReason.trim().length < 3}>
                      {busy ? "Saving…" : "Mark resolved"}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => void decide(issue, "dismissed")} disabled={busy || decisionReason.trim().length < 3}>
                      Dismiss
                    </button>
                  </div>
                </section>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}