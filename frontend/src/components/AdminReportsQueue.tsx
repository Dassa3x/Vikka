import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Admin queue for listing reports. The report decision is kept separate from
 * a corrective listing action: admins can inspect the listing/evidence, take
 * it out of public view for seller edits, or permanently delete it before
 * recording the report outcome.
 */

import { useRef, useCallback, useEffect, useState } from "react";
import {
  MAX_REPORT_DELETION_REASON,
  MAX_REPORT_MODERATION_REASON,
  MAX_REPORT_NOTE,
  REPORT_REASON_LABELS,
  type ListingReport,
  type ListingReportEvidence,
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

function formatPrice(evidence: ListingReportEvidence): string | null {
  if (evidence.price === null) return null;
  const amount = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(evidence.price);
  return `${amount}${evidence.pricePeriod ? ` / ${evidence.pricePeriod}` : ""}`;
}

export function AdminReportsQueue({ service }: { service: ReportsService }) {
  const [filter, setFilter] = useState<ReportFilter>("open");
  const [items, setItems] = useState<ListingReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const actionLock = useRef(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [evidenceFor, setEvidenceFor] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<ListingReportEvidence | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState("");
  const [correctionFor, setCorrectionFor] = useState<string | null>(null);
  const [correctionReason, setCorrectionReason] = useState("");
  const [deleteFor, setDeleteFor] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");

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

  const toggleEvidence = async (report: ListingReport) => {
    if (evidenceFor === report.id) {
      setEvidenceFor(null);
      setEvidence(null);
      setEvidenceError("");
      return;
    }
    setEvidenceFor(report.id);
    setEvidence(null);
    setEvidenceError("");
    setEvidenceLoading(true);
    const result = await safeServiceCall(() => service.fetchReportEvidence(report.id));
    if (result.error) setEvidenceError(result.error.message);
    else setEvidence(result.data);
    setEvidenceLoading(false);
  };

  const decide = async (report: ListingReport, decision: ReportDecision) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(report.id);
    setActionError("");
    setActionNotice("");
    const result = await safeServiceCall(() => service.resolveReport(report.id, decision, note));
    if (result.error) {
      actionLock.current = false;
      setBusyId(null);
      setActionError(result.error.message);
      return;
    }
    setNoteFor(null);
    setNote("");
    await load(true);
    actionLock.current = false;
    setBusyId(null);
  };

  const requestCorrection = async (report: ListingReport) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(report.id);
    setActionError("");
    setActionNotice("");
    const result = await safeServiceCall(() => service.returnListingForEdits(report.id, correctionReason));
    if (result.error) {
      actionLock.current = false;
      setBusyId(null);
      setActionError(result.error.message);
      return;
    }
    setCorrectionFor(null);
    setCorrectionReason("");
    setActionNotice("The listing is out of public view. The seller was told what to fix and must edit and resubmit it for approval.");
    setEvidence((current) => current ? { ...current, status: result.data.status } : current);
    await load(true);
    actionLock.current = false;
    setBusyId(null);
  };

  const permanentlyDelete = async (report: ListingReport, retry = false) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(report.id);
    setActionError("");
    setActionNotice("");
    const result = await safeServiceCall(() => retry
      ? service.retryReportedListingPhotoCleanup(report.id)
      : service.deleteReportedListing(report.id, deleteReason));
    if (result.error) {
      actionLock.current = false;
      setBusyId(null);
      setActionError(result.error.message);
      return;
    }
    setDeleteFor(null);
    setDeleteReason("");
    setDeleteConfirmation("");
    setEvidenceFor(null);
    setEvidence(null);
    setActionNotice(retry
      ? result.data.photoCleanupComplete
        ? "The deleted listing's photo cleanup is complete. Its report and moderation history remain preserved."
        : "Some stored photos could not be cleaned up yet. Use Retry photo cleanup again."
      : result.data.photoCleanupComplete
        ? "The listing was permanently deleted. Its report and moderation history were preserved."
        : "The listing was permanently deleted, but its stored photos could not all be cleaned up. Use Retry photo cleanup below.");
    await load(true);
    actionLock.current = false;
    setBusyId(null);
  };

  if (loading) return <LoadingBlock label="Loading reports…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <p className="helper">Review the listing and evidence first. For an active violation, take corrective action before recording the report outcome. A resolved or dismissed report does not itself change the listing.</p>
      <div className="panel-title">
        <h2>Listing reports</h2>
        <button type="button" onClick={() => void load(true)}>Refresh</button>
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

      {actionError && <p className="error-text" role="alert">{actionError}</p>}
      {actionNotice && <p className="helper" role="status">{actionNotice}</p>}

      {items.length === 0 ? (
        <p className="request-filter-empty">No reports match this filter.</p>
      ) : (
        items.map((report) => {
          const busy = busyId === report.id;
          const openEvidence = evidenceFor === report.id;
          const correctionOpen = correctionFor === report.id;
          const deleteOpen = deleteFor === report.id;
          return (
            <article className="request-card admin-report-card" key={report.id}>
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
                {report.listingDeleted && (
                  <p className="request-detail">
                    <strong>Deletion reason:</strong> {report.deletionReason || "Not recorded"}
                    {report.photoCleanupComplete ? " · Photo cleanup complete" : " · Photo cleanup needs retry"}
                  </p>
                )}
                {report.status !== "open" && (
                  <p className="request-detail helper">
                    Closed on {dateTime(report.resolvedAt)}
                    {report.resolutionNote ? ` · Note: “${report.resolutionNote}”` : ""}
                  </p>
                )}
              </div>

              <div className="request-actions">
                <button type="button" className="btn btn-secondary" onClick={() => void toggleEvidence(report)} disabled={busy}>
                  {openEvidence ? "Hide listing details" : "Review listing & evidence"}
                </button>
                {report.status === "open" && report.listingStatus === "approved" && !report.listingDeleted && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setCorrectionFor(correctionOpen ? null : report.id);
                      setCorrectionReason("");
                      setDeleteFor(null);
                    }}
                    disabled={busy}
                  >
                    Take out of public view & request edits
                  </button>
                )}
                {report.status === "open" && !report.listingDeleted && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      setDeleteFor(deleteOpen ? null : report.id);
                      setDeleteReason("");
                      setDeleteConfirmation("");
                      setCorrectionFor(null);
                    }}
                    disabled={busy}
                  >
                    Permanently delete…
                  </button>
                )}
                {report.listingDeleted && !report.photoCleanupComplete && (
                  <button type="button" className="btn btn-secondary" onClick={() => void permanentlyDelete(report, true)} disabled={busy}>
                    {busy ? "Retrying…" : "Retry photo cleanup"}
                  </button>
                )}
                {report.status === "open" && (
                  <>
                    <button type="button" className="btn btn-primary" onClick={() => void decide(report, "resolved")} disabled={busy}>
                      Mark resolved
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => void decide(report, "dismissed")} disabled={busy}>
                      Dismiss
                    </button>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => { setNoteFor(noteFor === report.id ? null : report.id); setNote(""); }}
                      disabled={busy}
                    >
                      {noteFor === report.id ? "Hide note" : "Add a note"}
                    </button>
                  </>
                )}
              </div>

              {openEvidence && (
                <section className="request-cancel admin-report-evidence" aria-label="Listing details and evidence">
                  <h4>Listing details and evidence</h4>
                  {evidenceLoading && <LoadingBlock label="Loading listing evidence…" />}
                  {evidenceError && <p className="error-text" role="alert">{evidenceError}</p>}
                  {evidence && (
                    <>
                      {evidence.deleted ? (
                        <>
                          <dl className="admin-report-evidence-grid">
                            <div><dt>Status</dt><dd>{evidence.status}</dd></div>
                          </dl>
                          <p className="admin-report-evidence-deleted">This listing was permanently deleted. The report and moderation history are retained.</p>
                        </>
                      ) : (
                        <>
                          <dl className="admin-report-evidence-grid">
                            <div><dt>Status</dt><dd>{evidence.status}</dd></div>
                            <div><dt>Seller</dt><dd>{evidence.sellerName}</dd></div>
                            {evidence.categoryName && <div><dt>Category</dt><dd>{evidence.categoryName}</dd></div>}
                            {evidence.listingType && <div><dt>Type</dt><dd>{evidence.listingType}</dd></div>}
                            {formatPrice(evidence) && <div><dt>Price</dt><dd>Rs. {formatPrice(evidence)}</dd></div>}
                            {evidence.location && <div><dt>Area</dt><dd>{evidence.location}</dd></div>}
                            {evidence.condition && <div><dt>Condition</dt><dd>{evidence.condition}</dd></div>}
                          </dl>
                          {evidence.description && (
                            <div className="admin-report-evidence-description">
                              <strong>Description</strong>
                              <p>{evidence.description}</p>
                            </div>
                          )}
                          {evidence.photos.length > 0 && (
                            <div className="review-images" aria-label="Listing photos">
                              {evidence.photos.map((photo) => <img key={photo.id} src={photo.url} alt={evidence.title} />)}
                            </div>
                          )}
                          {evidence.photoCount === 0 && <p className="helper">No photos were uploaded for this listing.</p>}
                          {evidence.photosFailed && <p className="helper">{evidence.photoError || "Some listing photos are unavailable."}</p>}
                        </>
                      )}
                    </>
                  )}
                </section>
              )}

              {report.status === "open" && correctionOpen && (
                <section className="request-cancel" aria-label="Request listing corrections">
                  <label>
                    What must the seller fix? This reason will appear in My Listings.
                    <textarea
                      value={correctionReason}
                      maxLength={MAX_REPORT_MODERATION_REASON}
                      onChange={(event) => setCorrectionReason(event.target.value)}
                      placeholder={evidence?.photoCount === 0 && evidence?.deleted === false
                        ? "Add clear, recent photos of the actual item before resubmitting for approval."
                        : "Describe the specific correction required before the listing can be approved again."}
                    />
                  </label>
                  {evidence && !evidence.deleted && evidence.photoCount === 0 && (
                    <button type="button" className="link-button" onClick={() => setCorrectionReason("Add clear, recent photos of the actual item before resubmitting for approval.")}>
                      Use missing-photo correction reason
                    </button>
                  )}
                  <div className="request-actions">
                    <button type="button" className="btn btn-primary" onClick={() => void requestCorrection(report)} disabled={busy || !correctionReason.trim()}>
                      {busy ? "Sending…" : "Unpublish & send correction request"}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setCorrectionFor(null)} disabled={busy}>Cancel</button>
                  </div>
                </section>
              )}

              {report.status === "open" && deleteOpen && (
                <section className="request-cancel admin-report-delete" aria-label="Confirm permanent deletion">
                  <h4>Permanently delete “{report.listingTitle}”?</h4>
                  <p>This permanently removes the listing and its stored photos. The report and moderation history will remain. Listings with request or rating history cannot be permanently deleted.</p>
                  <label>
                    Reason for permanent deletion (required)
                    <textarea
                      value={deleteReason}
                      maxLength={MAX_REPORT_DELETION_REASON}
                      onChange={(event) => setDeleteReason(event.target.value)}
                      placeholder="Record why this listing is being permanently removed."
                    />
                  </label>
                  <label>
                    Type DELETE to confirm
                    <input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" />
                  </label>
                  <div className="request-actions">
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => void permanentlyDelete(report)}
                      disabled={busy || !deleteReason.trim() || deleteConfirmation.trim() !== "DELETE"}
                    >
                      {busy ? "Deleting…" : "Confirm permanent deletion"}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setDeleteFor(null)} disabled={busy}>Cancel</button>
                  </div>
                </section>
              )}

              {report.status === "open" && noteFor === report.id && (
                <section className="request-cancel" aria-label="Report resolution note">
                  <label>
                    Note for the record (optional)
                    <textarea
                      value={note}
                      maxLength={MAX_REPORT_NOTE}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="What was done about this report?"
                    />
                  </label>
                </section>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}
