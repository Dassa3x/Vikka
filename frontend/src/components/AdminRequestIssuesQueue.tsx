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
  type AdminRequestIssue,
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
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState("");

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

  const decide = async (issue: AdminRequestIssue, decision: "resolved" | "dismissed") => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(issue.id);
    setActionError("");
    const result = await safeServiceCall(() => service.resolveAdminRequestIssue(issue.id, decision, note));
    if (result.error) {
      actionLock.current = false; setBusyId(null);
      setActionError(result.error.message);
      return;
    }
    setNoteFor(null);
    setNote("");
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
          return (
            <div className="request-card" key={issue.id}>
              <div>
                <span className={`badge badge-${issue.status === "open" ? "warning" : "neutral"}`}>
                  {REQUEST_ISSUE_STATUS_LABELS[issue.status]}
                </span>
                <h3>{issue.listingTitle}</h3>
                <p>
                  {issue.requestType === "rent" ? "Rental" : "Request"} · {issue.requestStatus} · reported{" "}
                  {dateTime(issue.reportedAt)}
                </p>
                <p className="request-detail">
                  <strong>Reported by:</strong> {issue.reporterName ?? "Unknown"} ({issue.reporterRole}) ·{" "}
                  <strong>Other participant:</strong> {issue.otherParticipantName ?? "Unknown"}
                </p>
                <p className="request-detail">
                  <strong>Reason:</strong> {issue.reason}
                </p>
                {issue.description && <small>“{issue.description}”</small>}
                {issue.status !== "open" && (
                  <p className="request-detail helper">
                    Closed on {dateTime(issue.resolvedAt)}
                    {issue.resolutionNote ? ` · Note: “${issue.resolutionNote}”` : ""}
                  </p>
                )}
              </div>

              {issue.status === "open" && (
                <div className="request-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void decide(issue, "resolved")}
                    disabled={busy}
                  >
                    Mark resolved
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void decide(issue, "dismissed")}
                    disabled={busy}
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setNoteFor(noteFor === issue.id ? null : issue.id);
                      setNote("");
                    }}
                    disabled={busy}
                  >
                    {noteFor === issue.id ? "Hide note" : "Add a note"}
                  </button>
                </div>
              )}

              {issue.status === "open" && noteFor === issue.id && (
                <div className="request-cancel">
                  <label>
                    Note for the record (optional)
                    <textarea
                      value={note}
                      maxLength={MAX_ISSUE_DESCRIPTION}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="What was done about this report?"
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}