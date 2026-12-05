import { safeServiceCall } from "../lib/safe-service-call";
import { useRef, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { createNotificationsService } from "../services/notifications";
import { createRatingsService, type ListingRating } from "../services/ratings";
import { createReportsService } from "../services/reports";
import { createRequestsService, REQUEST_ISSUE_TYPES, REQUEST_ISSUE_TYPE_LABELS, type RequestIssueType, type RequestRecord, type RequestIssue } from "../services/requests";
import { NotificationsPanel } from "./NotificationsPanel";
import { NotificationsBell } from "./NotificationsBell";
import { ReviewsPanel } from "./ReviewsPanel";
import { RatingDialog } from "./RatingDialog";
import { ReportDialog } from "./ReportDialog";
import { AccountReportDialog } from "./AccountReportDialog";
import { AdminReportsQueue } from "./AdminReportsQueue";
import { AdminRequestIssuesQueue } from "./AdminRequestIssuesQueue";
import { ErrorBlock } from "./Feedback";

const notifications = createNotificationsService(supabase);
const ratings = createRatingsService(supabase);
const reports = createReportsService(supabase);
const requests = createRequestsService(supabase);
export const LiveReviews = () => <ReviewsPanel service={ratings} />;
export const LiveListingReports = () => <AdminReportsQueue service={reports} />;
export const LiveDisputes = () => <AdminRequestIssuesQueue service={requests} />;
export function LiveNotifications({ onRequests, onListings, onReviewListing }: { onRequests: () => void; onListings: () => void; onReviewListing?: () => void }) {
  return <NotificationsPanel service={notifications} onOpenRequests={onRequests} onOpenListings={onListings} onReviewListing={onReviewListing} onChanged={() => window.dispatchEvent(new Event("vikka:notifications-changed"))} />;
}
export function LiveNotificationsBell({ onReviewListing, onViewAll }: { onReviewListing: () => void; onViewAll: () => void }) {
  return <NotificationsBell
    service={notifications}
    onReviewListing={onReviewListing}
    onViewAll={onViewAll}
    onChanged={() => window.dispatchEvent(new Event("vikka:notifications-changed"))}
    floating
  />;
}
export function UnreadBadge() {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => { let active = true; const load = () => { void safeServiceCall(() => notifications.fetchUnreadCount()).then(r => { if (active) setCount(r.error ? null : r.data); }); }; load(); const timer = window.setInterval(load, 30000); window.addEventListener("vikka:notifications-changed", load); return () => { active = false; window.clearInterval(timer); window.removeEventListener("vikka:notifications-changed", load); }; }, []);
  return count ? <b className="portal-nav-count" aria-label={`${count} unread notifications`}>{count}</b> : null;
}

export function ListingCommunity({ id, title, sellerId, onLogin }: { id: string; title: string; sellerId: string; onLogin: () => void }) {
  const [rating, setRating] = useState<ListingRating | null>(null);
  const [ratingError, setRatingError] = useState("");
  const [report, setReport] = useState(false);
  const [accountReport, setAccountReport] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [viewerId, setViewerId] = useState<string | null>(null);
  useEffect(() => { let active = true; void safeServiceCall(() => ratings.fetchListingRating(id)).then(r => { if (active) { setRating(r.data); setRatingError(r.error?.message ?? ""); } }); void supabase.auth.getUser().then(r => { if (active) { setLoggedIn(Boolean(r.data.user)); setViewerId(r.data.user?.id ?? null); } }).catch(() => {}); return () => { active = false; }; }, [id]);
  return <><p>{ratingError ? "Seller ratings are temporarily unavailable." : rating?.ratingCount ? `Seller rating: ${rating.averageScore.toFixed(1)} / 5 (${rating.ratingCount} ratings)` : "No seller ratings yet."}</p><div className="request-actions"><button className="btn btn-secondary" onClick={() => setReport(true)}>Report this listing</button>{viewerId !== sellerId && <button className="btn btn-ghost" onClick={() => setAccountReport(true)}>Report seller account</button>}</div>{report && <ReportDialog listingId={id} listingTitle={title} loggedIn={loggedIn} service={reports} onLogin={onLogin} onClose={() => setReport(false)} />}{accountReport && <AccountReportDialog userId={sellerId} service={reports} loggedIn={loggedIn} onLogin={onLogin} onClose={() => setAccountReport(false)} />}</>;
}

export function RequestAftercare({ row, otherName }: { row: RequestRecord; otherName: string }) {
  const [ratingOpen, setRatingOpen] = useState(false);
  const [rated, setRated] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [issueType, setIssueType] = useState<RequestIssueType | "">("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const issueLock = useRef(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<RequestIssue[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => { let active = true; void safeServiceCall(() => requests.fetchMyRequestIssues()).then(r => { if (active) { setIssues((r.data ?? []).filter(i => i.requestId === row.id)); setError(r.error?.message ?? ""); } }); if (row.status === "completed") void safeServiceCall(() => ratings.fetchMyRatings("given")).then(r => { if (active && r.data) setRated(r.data.some(rating => rating.requestId === row.id)); }); return () => { active = false; }; }, [row.id, row.status, version]);
  async function submitIssue(event: React.FormEvent) {
    event.preventDefault(); if (issueLock.current) return;
    if (!issueType) { setError("Choose a transaction issue type."); return; }
    if (reason.trim().length < 3 || reason.trim().length > 1000 || description.trim().length > 2000) { setError("Enter a reason of 3–1000 characters and details up to 2000 characters."); return; }
    issueLock.current = true; setBusy(true); setError("");
    const result = await safeServiceCall(() => requests.reportRequestIssue(row.id, reason, description, issueType)); issueLock.current = false; setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    setReportOpen(false); setReason(""); setIssueType(""); setDescription(""); setVersion(v => v + 1);
  }
  return <section className="request-aftercare">
    <div className="request-live-actions">{row.status === "completed" && <button className="btn btn-secondary" disabled={rated} onClick={() => setRatingOpen(true)}>{rated ? "Rating submitted" : "Leave a rating"}</button>}<button className="btn btn-secondary" disabled={issues.some(i => i.status === "open")} onClick={() => setReportOpen(true)}>Report transaction issue</button><button className="btn btn-ghost" onClick={() => setVersion(v => v + 1)}>Refresh issue status</button></div>
    {error && <ErrorBlock message={error} />}
    {ratingOpen && <RatingDialog requestId={row.id} listingTitle={row.listingTitle} otherName={otherName} service={ratings} onClose={() => setRatingOpen(false)} onSaved={() => setRated(true)} />}
    {reportOpen && <form className="form-stack panel" onSubmit={event => void submitIssue(event)}>
      <h4>Report a transaction issue</h4>
      <label>Issue type<select required value={issueType} onChange={event => setIssueType(event.target.value as RequestIssueType | "")} disabled={busy}>
        <option value="">Choose an issue type</option>
        {REQUEST_ISSUE_TYPES.map(type => <option key={type} value={type}>{REQUEST_ISSUE_TYPE_LABELS[type]}</option>)}
      </select></label>
      <label>Reason<input required minLength={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} /></label>
      <label>Details (optional)<textarea maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} disabled={busy} /></label>
      <p className="helper">Do not include ID numbers, ID photos or passwords. Reporting an issue does not cancel or complete this transaction.</p>
      <button className="btn btn-primary" disabled={busy || !issueType || reason.trim().length < 3}>{busy ? "Sending…" : "Submit issue"}</button>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setReportOpen(false)}>Close</button>
    </form>}
    {issues.map(issue => <div className="panel" key={issue.id}><strong>Issue: {issue.status} · {REQUEST_ISSUE_TYPE_LABELS[issue.issueType]}</strong><p>{issue.reason}</p>{issue.resolutionNote && <p>Admin response: {issue.resolutionNote}</p>}</div>)}
  </section>;
}
