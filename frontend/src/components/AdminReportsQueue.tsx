import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Admin queue for listing reports.
 *
 * The row itself is the audit record: who reported, why, who closed it and
 * when. A closed report cannot be decided again.
 */

import { useRef, useCallback, useEffect, useState } from "react";
import {
  MAX_REPORT_NOTE,
  REPORT_REASON_LABELS,
  type ListingReport,
  type ReportDecision,
  type ReportFilter,
  type ReportsService,
} from "../services/reports";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const FILTERS: Array<{ value: ReportFilter; label: string }> = [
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

export function AdminReportsQueue({ service }: { service: ReportsService }) {
  const [filter, setFilter] = useState<ReportFilter>("open");
  const [items, setItems] = useState<ListingReport[]>([]);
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
      const result = await safeServiceCall(() => service.fetchReports(filter));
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

  const decide = async (report: ListingReport, decision: ReportDecision) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(report.id);
    setActionError("");
    const result = await safeServiceCall(() => service.resolveReport(report.id, decision, note));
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

  if (loading) return <LoadingBlock label="Loading reports…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <p className="helper">Closing a report records the review decision. It does not automatically remove the listing.</p>
      <div className="panel-title">
        <h2>Listing reports</h2>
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
        <p className="request-filter-empty">No reports match this filter.</p>
      ) : (
        items.map((report) => {
          const busy = busyId === report.id;
          return (
            <div className="request-card" key={report.id}>
              <div>
                <span className={`badge badge-${report.status === "open" ? "warning" : "neutral"}`}>
                  {report.status === "open" ? "Open" : report.status === "resolved" ? "Resolved" : "Dismissed"}
                </span>
                <h3>{report.listingTitle}</h3>
                <p>
                  {REPORT_REASON_LABELS[report.reason] ?? report.reason} · reported {dateTime(report.createdAt)}
                </p>
                {report.details && <small>“{report.details}”</small>}
                <p className="request-detail">
                  <strong>Seller:</strong> {report.sellerName} · <strong>Reported by:</strong> {report.reporterName} ·{" "}
                  <strong>Listing status:</strong> {report.listingStatus || "unknown"}
                </p>
                {report.status !== "open" && (
                  <p className="request-detail helper">
                    Closed on {dateTime(report.resolvedAt)}
                    {report.resolutionNote ? ` · Note: “${report.resolutionNote}”` : ""}
                  </p>
                )}
              </div>

              {report.status === "open" && (
                <div className="request-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void decide(report, "resolved")}
                    disabled={busy}
                  >
                    Mark resolved
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void decide(report, "dismissed")}
                    disabled={busy}
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setNoteFor(noteFor === report.id ? null : report.id);
                      setNote("");
                    }}
                    disabled={busy}
                  >
                    {noteFor === report.id ? "Hide note" : "Add a note"}
                  </button>
                </div>
              )}

              {report.status === "open" && noteFor === report.id && (
                <div className="request-cancel">
                  <label>
                    Note for the record (optional)
                    <textarea
                      value={note}
                      maxLength={MAX_REPORT_NOTE}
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
