import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { safeServiceCall } from "../lib/safe-service-call";
import { PROFILE_DETAILS_ENABLED } from "../lib/feature-flags";
import { supabase } from "../lib/supabase";
import { createAdminService, type AccountReport, type AccountReportFilter, type AdminCategory, type AdminListing, type AdminUser, type AdminUserDetails, type AdminUserRequest, type AuditEntry, type MarketplaceSettings, type UserModerationAction } from "../services/admin";
import { createModerationService } from "../services/moderation";
import { createReportsService } from "../services/reports";
import { createRequestsService } from "../services/requests";
import { AdminPendingQueue } from "./AdminPendingQueue";
import { AdminReportsQueue } from "./AdminReportsQueue";
import { AdminRequestIssuesQueue } from "./AdminRequestIssuesQueue";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const admin = createAdminService(supabase);
const moderation = createModerationService(supabase);
const reports = createReportsService(supabase);
const requests = createRequestsService(supabase);
const ADMIN_USER_PAGE_SIZE = 25;

const dateTime = (value: string | null | undefined): string => value
  ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Colombo" }).format(new Date(value))
  : "—";
const money = (value: number | null): string => value === null ? "—" : `Rs. ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(value)}`;
const calendarDate = (value: string | null | undefined): string => value
  ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Colombo" }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`))
  : "—";
const statusLabel = (value: string): string => value.split("_").map(part => part ? part[0].toUpperCase() + part.slice(1) : part).join(" ");
const requestPerspective = (request: AdminUserRequest): string => {
  if (request.direction === "sent") {
    if (request.requestType === "rent") return "This user requested to rent from the listing owner";
    if (request.requestType === "sell") return "This user requested to buy from the seller";
    if (request.requestType === "exchange") return "This user requested an exchange with the owner";
    return "This user requested a donation from the owner";
  }
  if (request.requestType === "rent") return "This user received a rental request from a renter";
  if (request.requestType === "sell") return "This user received a purchase request from a buyer";
  if (request.requestType === "exchange") return "This user received an exchange request";
  return "This user received a donation request";
};

export function AdminDashboard({ section, onSection }: { section: string; onSection: (section: string) => void }) {
  if (section === "Dashboard") return <DashboardOverview onSection={onSection} />;
  if (section === "Listing Approval") {
    return <PendingListings />;
  }
  if (section === "Published Listings") return <ListingModerationQueue hidden={false} />;
  if (section === "Hidden Listings") return <ListingModerationQueue hidden />;
  if (section === "Reports" || section === "Listing Reports" || section === "Account Reports") return <ReportsWorkspace onUsers={() => onSection("Users")} initialTab={section === "Account Reports" ? "accounts" : "listings"} />;
  if (section === "Transaction Issues") return <AdminRequestIssuesQueue service={requests} />;
  if (section === "Users") return <UsersManager />;
  if (section === "Categories & Rules") return <CategoryAndRulesManager />;
  if (section === "Audit Log") return <AuditLog />;
  return <section className="panel"><h2>Choose an admin section</h2><p>Use the operations menu to review listings, accounts, reports, marketplace settings, and the audit log.</p></section>;
}

function DashboardOverview({ onSection }: { onSection: (section: string) => void }) {
  const [counts, setCounts] = useState<{ pendingListings: number; openReports: number; openDisputes: number; overdueRentals: number } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const result = await safeServiceCall(() => admin.fetchDashboardCounts());
    if (result.error) setError(result.error.message);
    else { setCounts(result.data); setError(""); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(true), 30_000); return () => window.clearInterval(timer); }, [load, version]);
  const metrics = [
    { title: "Pending listings", count: counts?.pendingListings ?? 0, section: "Listing Approval", note: "Waiting for review" },
    { title: "Open reports", count: counts?.openReports ?? 0, section: "Reports", note: "Listing and account reports" },
    { title: "Open disputes", count: counts?.openDisputes ?? 0, section: "Transaction Issues", note: "Participant reports" },
    { title: "Overdue rentals", count: counts?.overdueRentals ?? 0, section: "Transaction Issues", note: "Past return date" },
  ];
  return <section className="admin-overview">
    <div className="panel-title"><div><span className="eyebrow">Vikka operations</span><h2>Marketplace overview</h2><p className="helper">Live counts refresh every 30 seconds. Select a count to open its queue.</p></div><button type="button" className="btn btn-secondary" disabled={loading} onClick={() => { setVersion(v => v + 1); void load(); }}>Refresh</button></div>
    {error && <ErrorBlock message={error} onRetry={() => void load()} />}
    {loading && !counts ? <LoadingBlock label="Loading live dashboard counts…" /> : <div className="admin-metric-grid">
      {metrics.map(metric => <button type="button" className="admin-metric-card" key={metric.title} onClick={() => onSection(metric.section)}>
        <span>{metric.title}</span><strong>{metric.count}</strong><small>{metric.note} · Open queue →</small>
      </button>)}
    </div>}
    <div className="admin-shortcuts panel">
      <h3>Operations</h3>
      <div className="request-actions">
        {["Published Listings", "Hidden Listings", "Users", "Account Reports", "Categories & Rules", "Audit Log"].map(name => <button className="btn btn-secondary" type="button" key={name} onClick={() => onSection(name)}>{name}</button>)}
      </div>
    </div>
  </section>;
}

function PendingListings() {
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => { let active = true; void supabase.auth.getUser().then(({ data }) => { if (active) setUserId(data.user?.id ?? null); }); return () => { active = false; }; }, []);
  return <AdminPendingQueue service={moderation} currentUserId={userId} />;
}

function ListingModerationQueue({ hidden }: { hidden: boolean }) {
  const [items, setItems] = useState<AdminListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const actionLock = useRef(false);
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const result = await safeServiceCall(() => hidden ? admin.fetchHiddenListings() : admin.fetchPublishedListings());
    if (result.error) { setError(result.error.message); if (!silent) setItems([]); }
    else { setItems(result.data); setError(""); }
    setLoading(false);
  }, [hidden]);
  useEffect(() => { void load(); return () => { setItems([]); }; }, [load, version]);
  useEffect(() => { let active = true; void supabase.auth.getUser().then(({ data }) => { if (active) setUserId(data.user?.id ?? null); }); return () => { active = false; }; }, []);
  async function updateVisibility(listing: AdminListing) {
    if (actionLock.current) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) { setError(hidden ? "Enter a restore reason of at least 3 characters." : "Enter a hide reason of at least 3 characters."); return; }
    actionLock.current = true; setBusyId(listing.id); setError(""); setNotice("");
    const result = await safeServiceCall(() => hidden ? admin.restoreHiddenListing(listing.id, trimmed) : admin.hideListing(listing.id, trimmed));
    if (result.error) { setError(result.error.message); actionLock.current = false; setBusyId(null); return; }
    setReasonFor(null); setReason(""); setNotice(hidden ? `${listing.title} is restored to public Browse.` : `${listing.title} is hidden from public Browse and its direct page.`);
    setVersion(v => v + 1); actionLock.current = false; setBusyId(null);
  }
  return <section className="panel">
    <div className="panel-title"><div><h2>{hidden ? "Hidden listings" : "Published listings"}</h2><p className="helper">{hidden ? "Hidden listings stay in transaction and moderation history. Restoring republishes the unchanged listing." : "Hide scam, spam, or prohibited listings from Browse, direct pages, and public photo links. Each action needs a reason."}</p></div><button type="button" className="btn btn-secondary" disabled={loading} onClick={() => { setVersion(v => v + 1); void load(true); }}>Refresh</button></div>
    {error && <ErrorBlock message={error} />}{notice && <p role="status" className="helper">{notice}</p>}
    {loading ? <LoadingBlock label={hidden ? "Loading hidden listings…" : "Loading published listings…"} /> : !error && items.length === 0 ? <p className="request-filter-empty">{hidden ? "No listings are currently hidden for moderation." : "No published listings are available to review."}</p> : <div className="admin-listing-grid">{items.map(listing => {
      const currentReason = reasonFor === listing.id;
      const busy = busyId === listing.id;
      return <article className="request-card admin-listing-card" key={listing.id}>
        <div><h3>{listing.title}</h3><p>{listing.listingType} · {listing.categoryName ?? "Uncategorised"} · {money(listing.price)}{listing.pricePeriod ? ` / ${listing.pricePeriod}` : ""}</p>
          <p><strong>Seller:</strong> {listing.sellerName} · <strong>Area:</strong> {listing.location}{listing.condition ? ` · ${listing.condition}` : ""}</p>
          <p className="request-detail" style={{ whiteSpace: "pre-wrap" }}>{listing.description}</p>
          {listing.hiddenAt && <p><strong>Hidden:</strong> {dateTime(listing.hiddenAt)} · <strong>Reason:</strong> {listing.hiddenReason}</p>}
          {listing.photos.length > 0 && <div className="review-images" aria-label={`${listing.title} photos`}>{listing.photos.map(photo => <img key={photo.id} src={photo.url} alt={listing.title} loading="lazy" />)}</div>}
          {listing.photosFailed && <p className="helper">Some listing photos could not be loaded.</p>}
          {listing.photoCount === 0 && <p className="helper">No photos are attached.</p>}
        </div>
        <div className="request-actions">
          <button type="button" className={hidden ? "btn btn-primary" : "btn btn-danger"} disabled={busy || (!hidden && listing.sellerId === userId)} onClick={() => { setReasonFor(currentReason ? null : listing.id); setReason(""); setError(""); }}>
            {hidden ? "Restore listing…" : "Hide listing…"}
          </button>
          {!hidden && listing.sellerId === userId && <small>Admins cannot moderate their own listing.</small>}
        </div>
        {currentReason && <div className="request-cancel">
          <label>{hidden ? "Reason for restoring this listing (required)" : "Reason for hiding this listing (required)"}<textarea value={reason} maxLength={1000} onChange={event => setReason(event.target.value)} placeholder={hidden ? "Record why it is safe to republish." : "Record the policy or safety reason for removal."} disabled={busy} /></label>
          <div className="request-actions"><button type="button" className={hidden ? "btn btn-primary" : "btn btn-danger"} disabled={busy || reason.trim().length < 3} onClick={() => void updateVisibility(listing)}>{busy ? "Saving…" : hidden ? "Restore to public Browse" : "Hide from public Browse"}</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setReasonFor(null)}>Cancel</button></div>
        </div>}
      </article>;
    })}</div>}
  </section>;
}

function UsersManager() {
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [totalUsers, setTotalUsers] = useState<number | null>(null);
  const [pageOffset, setPageOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [details, setDetails] = useState<AdminUserDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [history, setHistory] = useState<UserModerationAction[]>([]);
  const [reason, setReason] = useState("");
  const [action, setAction] = useState<"warning" | "suspended" | "restored">("warning");
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const detailRequestId = useRef(0);
  const directoryRequestId = useRef(0);

  const loadUsersPage = useCallback(async (offset = 0) => {
    const requestId = ++directoryRequestId.current;
    detailRequestId.current += 1;
    setLoading(true); setError(""); setSelected(null); setDetails(null); setDetailsLoading(false); setHistory([]); setSearched("");
    const result = await safeServiceCall(() => admin.fetchUsersPage(ADMIN_USER_PAGE_SIZE, offset));
    if (requestId !== directoryRequestId.current) return;
    setLoading(false);
    if (result.error) { setUsers([]); setError(result.error.message); }
    else { setUsers(result.data.users); setTotalUsers(result.data.totalUsers); setPageOffset(offset); }
  }, []);

  const runUserSearch = useCallback(async (searchTerm: string) => {
    const trimmed = searchTerm.trim();
    if (trimmed.length < 2) { setError("Enter at least 2 characters to search by name or email."); return; }
    const requestId = ++directoryRequestId.current;
    detailRequestId.current += 1;
    setLoading(true); setError(""); setSelected(null); setDetails(null); setDetailsLoading(false); setHistory([]); setSearched(trimmed);
    const result = await safeServiceCall(() => admin.searchUsers(trimmed));
    if (requestId !== directoryRequestId.current) return;
    setLoading(false);
    if (result.error) { setUsers([]); setError(result.error.message); }
    else setUsers(result.data);
  }, []);

  useEffect(() => { void loadUsersPage(0); }, [loadUsersPage]);

  async function search(event?: FormEvent) {
    event?.preventDefault();
    await runUserSearch(query);
  }

  async function refreshUsers() {
    if (searched) await runUserSearch(searched);
    else await loadUsersPage(pageOffset);
  }

  async function showAllUsers() {
    setQuery("");
    await loadUsersPage(0);
  }

  async function chooseUser(user: AdminUser) {
    const requestId = ++detailRequestId.current;
    setSelected(user); setDetails(null); setDetailsLoading(PROFILE_DETAILS_ENABLED); setHistory([]);
    setAction(user.suspended ? "restored" : "warning"); setReason(""); setError("");
    const [detailsResult, historyResult] = await Promise.all([
      PROFILE_DETAILS_ENABLED
        ? safeServiceCall(() => admin.fetchUserDetails(user.userId))
        : Promise.resolve(null),
      safeServiceCall(() => admin.fetchUserModerationActions(user.userId)),
    ]);
    if (requestId !== detailRequestId.current) return;
    setDetailsLoading(false);
    if (detailsResult && !detailsResult.error) setDetails(detailsResult.data);
    if (!historyResult.error) setHistory(historyResult.data);
    setError([detailsResult?.error?.message, historyResult.error?.message].filter(Boolean).join(" "));
  }

  async function saveModeration(event: FormEvent) {
    event.preventDefault();
    if (!selected || actionLock.current) return;
    const target = selected;
    actionLock.current = true; setBusy(true); setError("");
    const result = await safeServiceCall(() => admin.moderateUser(target.userId, action, reason));
    if (result.error) { setError(result.error.message); actionLock.current = false; setBusy(false); return; }
    setReason("");
    await refreshUsers();
    const requestId = ++detailRequestId.current;
    setSelected({ ...target, suspended: result.data.suspended, suspensionReason: result.data.suspended ? target.suspensionReason : null });
    setAction(result.data.suspended ? "restored" : "warning");
    setDetails(null); setDetailsLoading(PROFILE_DETAILS_ENABLED); setHistory([]);
    const [detailsResult, historyResult] = await Promise.all([
      PROFILE_DETAILS_ENABLED
        ? safeServiceCall(() => admin.fetchUserDetails(target.userId))
        : Promise.resolve(null),
      safeServiceCall(() => admin.fetchUserModerationActions(target.userId)),
    ]);
    if (requestId === detailRequestId.current) {
      setDetailsLoading(false);
      if (detailsResult && !detailsResult.error) setDetails(detailsResult.data);
      if (!historyResult.error) setHistory(historyResult.data);
      setError([detailsResult?.error?.message, historyResult.error?.message].filter(Boolean).join(" "));
    }
    actionLock.current = false; setBusy(false);
  }
  const selectedFromResults = selected ? users.find(user => user.userId === selected.userId) ?? selected : null;
  return <section className="panel admin-users-panel">
    <div className="panel-title admin-users-title">
      <div><h2>Users</h2><p className="helper">Latest registered accounts appear first. Search by name or email; unconfirmed accounts are included. Warnings, suspensions, and restores are recorded with the admin and reason.</p></div>
      <div className="admin-user-header-actions">
        <div className="admin-user-total" aria-live="polite"><span>Total registered users</span><strong>{totalUsers === null ? "—" : new Intl.NumberFormat("en-LK").format(totalUsers)}</strong></div>
        <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => void refreshUsers()}>Refresh</button>
      </div>
    </div>
    <form className="admin-search-row" onSubmit={event => void search(event)}><label htmlFor="admin-user-search">Name or email</label><input id="admin-user-search" value={query} onChange={event => setQuery(event.target.value)} minLength={2} maxLength={160} placeholder="Search users" /><button className="btn btn-primary" disabled={loading || query.trim().length < 2}>{loading ? searched ? "Searching…" : "Loading…" : "Search"}</button></form>
    {error && <ErrorBlock message={error} />}
    {searched && !loading && !error && <div className="admin-user-results-summary"><p className="helper">Results for “{searched}” ({users.length} shown; search returns up to 50 matches).</p><button type="button" className="btn btn-secondary" onClick={() => void showAllUsers()}>Show all users</button></div>}
    {loading ? <LoadingBlock label={searched ? "Searching user accounts…" : "Loading user accounts…"} /> : !error && users.length === 0 ? <p className="request-filter-empty">{searched ? `No user accounts match “${searched}”.` : "No user accounts have been registered yet."}</p> : !error && users.map(user => <button type="button" className={`admin-user-result ${selected?.userId === user.userId ? "active" : ""}`} key={user.userId} onClick={() => void chooseUser(user)}>
      <span><strong>{user.fullName}</strong><small>{user.email}</small></span>
      <span>{user.role} · {user.emailConfirmed ? "Email confirmed" : "Unconfirmed"}</span>
      <span className={user.suspended ? "status-suspended" : "status-active"}>{user.suspended ? "Suspended" : "Active"} · {user.warningCount} warning{user.warningCount === 1 ? "" : "s"}</span>
    </button>)}
    {!searched && !loading && !error && totalUsers !== null && totalUsers > ADMIN_USER_PAGE_SIZE && <nav className="admin-user-pagination" aria-label="User list pages">
      <span>Showing {users.length === 0 ? 0 : pageOffset + 1}–{Math.min(pageOffset + users.length, totalUsers)} of {new Intl.NumberFormat("en-LK").format(totalUsers)} registered users</span>
      <div><button type="button" className="btn btn-secondary" disabled={pageOffset === 0} onClick={() => void loadUsersPage(Math.max(0, pageOffset - ADMIN_USER_PAGE_SIZE))}>Previous page</button><button type="button" className="btn btn-secondary" disabled={pageOffset + ADMIN_USER_PAGE_SIZE >= totalUsers} onClick={() => void loadUsersPage(pageOffset + ADMIN_USER_PAGE_SIZE)}>Next page</button></div>
    </nav>}
    {selectedFromResults && <article className="panel admin-user-detail">
      <h3>{details?.profile.fullName ?? selectedFromResults.fullName}</h3>
      <p>{details?.profile.email ?? selectedFromResults.email} · {details?.profile.role ?? selectedFromResults.role}</p>
      <section className="admin-user-section">
        <h4>Account details</h4>
        <dl className="admin-profile-grid">
          <div><dt>Email</dt><dd>{details?.profile.email ?? selectedFromResults.email}</dd></div>
          <div><dt>Role</dt><dd>{details?.profile.role ?? selectedFromResults.role}</dd></div>
          <div><dt>Email status</dt><dd>{selectedFromResults.emailConfirmed ? "Confirmed" : "Not confirmed"}</dd></div>
          <div><dt>Account created</dt><dd>{dateTime(selectedFromResults.createdAt)}</dd></div>
          <div><dt>Last sign-in</dt><dd>{dateTime(selectedFromResults.lastSignInAt)}</dd></div>
          <div><dt>Account status</dt><dd>{selectedFromResults.suspended ? `Suspended — ${selectedFromResults.suspensionReason ?? "reason recorded"}` : "Active"}</dd></div>
          <div><dt>Warnings</dt><dd>{selectedFromResults.warningCount}</dd></div>
        </dl>
      </section>

      {PROFILE_DETAILS_ENABLED && detailsLoading && <LoadingBlock label="Loading private profile and marketplace activity…" />}
      {PROFILE_DETAILS_ENABLED && !detailsLoading && details && <>
        <section className="admin-user-section">
          <h4>Profile details</h4>
          <dl className="admin-profile-grid">
            <div><dt>Phone number</dt><dd>{details.profile.phoneNumber ?? "—"} <small>(not independently verified)</small></dd></div>
            <div><dt>Birth year</dt><dd>{details.profile.birthYear ?? "—"}</dd></div>
            <div><dt>Faculty</dt><dd>{details.profile.facultyName ?? "—"}</dd></div>
            <div><dt>CINEC ID number</dt><dd>{details.profile.cinecIdNumber ?? "—"}</dd></div>
          </dl>
        </section>

        <section className="admin-user-section">
          <h4>Listings ({details.listings.length})</h4>
          {details.listings.length === 0 ? <p className="helper">This account has no listings.</p> : <div className="admin-activity-list">
            {details.listings.map(listing => <article className="admin-activity-card" key={listing.id}>
              <div className="admin-activity-title">
                <span className={`badge badge-${listing.listingType}`}>{statusLabel(listing.listingType)}</span>
                <span className="badge badge-neutral">{statusLabel(listing.status)}</span>
                <h5>{listing.title}</h5>
              </div>
              <p><strong>Created:</strong> {dateTime(listing.createdAt)} · <strong>Price:</strong> {money(listing.price)}{listing.pricePeriod ? ` / ${listing.pricePeriod}` : ""}</p>
              {listing.hiddenAt && <p><strong>Hidden:</strong> {dateTime(listing.hiddenAt)}</p>}
            </article>)}
          </div>}
        </section>

        <section className="admin-user-section">
          <h4>Requests & completed activity ({details.requests.length})</h4>
          <p className="helper">Only the stored “completed” status is shown as completed activity. Accepted and handed-over records are active; other statuses remain requests. Agreed amounts are informational only—Vikka does not collect or confirm payments.</p>
          {details.requests.length === 0 ? <p className="helper">This account has no rent, sell, exchange, or donation requests.</p> : <div className="admin-activity-list">
            {details.requests.map(request => {
              const completed = request.status === "completed";
              const active = request.status === "accepted" || request.status === "handed_over";
              const tone = completed || active ? "success" : request.status === "pending" ? "warning" : "neutral";
              const kind = completed ? "Completed activity" : active ? "Active transaction" : "Request";
              return <article className="admin-activity-card" key={request.id}>
                <div className="admin-activity-heading">
                  <div className="admin-activity-title">
                    <span className={`badge badge-${tone}`}>{statusLabel(request.status)}</span>
                    <span className="badge badge-neutral">{kind}</span>
                    <h5>{request.listingTitle}</h5>
                    <p>{statusLabel(request.requestType)} · {requestPerspective(request)}</p>
                    <p><strong>Other participant:</strong> {request.counterpartyName}{request.counterpartyEmail ? ` · ${request.counterpartyEmail}` : ""}</p>
                  </div>
                  <div className="admin-activity-dates">
                    <p><strong>Request date:</strong> {dateTime(request.createdAt)}</p>
                    {request.decidedAt && <p><strong>Decision date:</strong> {dateTime(request.decidedAt)}</p>}
                    {(request.startDate || request.endDate) && <p><strong>Rental dates:</strong> {calendarDate(request.startDate)} – {calendarDate(request.endDate)}</p>}
                    {request.handedOverAt && <p><strong>Handover:</strong> {dateTime(request.handedOverAt)}</p>}
                    {request.completedAt && <p><strong>Completed:</strong> {dateTime(request.completedAt)}</p>}
                    {request.agreedPrice !== null && <p><strong>Agreed amount:</strong> {money(request.agreedPrice)} <small>(not a payment record)</small></p>}
                  </div>
                </div>
              </article>;
            })}
          </div>}
        </section>
      </>}

      {selectedFromResults.role === "admin" ? <p className="helper">Administrator accounts are protected from moderation actions.</p> : <form className="form-stack" onSubmit={event => void saveModeration(event)}>
        <label>Action<select value={action} onChange={event => setAction(event.target.value as typeof action)} disabled={busy}><option value="warning">Issue warning</option><option value="suspended" disabled={selectedFromResults.suspended}>Suspend marketplace activity</option><option value="restored" disabled={!selectedFromResults.suspended}>Restore account</option></select></label>
        <label>Reason (required)<textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} placeholder="Explain the account action." disabled={busy} /></label>
        <button className="btn btn-primary" disabled={busy || reason.trim().length < 3}>{busy ? "Saving…" : action === "warning" ? "Record warning" : action === "suspended" ? "Suspend account" : "Restore account"}</button>
      </form>}
      <h4>Moderation history</h4>
      {history.length === 0 ? <p className="helper">No warnings, suspensions, or restores are recorded.</p> : <ol className="admin-audit-mini">{history.map(entry => <li key={entry.id}><strong>{entry.action}</strong> · {dateTime(entry.createdAt)} · {entry.actorName}<p>{entry.reason}</p></li>)}</ol>}
    </article>}
  </section>;
}

function ReportsWorkspace({ onUsers, initialTab = "listings" }: { onUsers: () => void; initialTab?: "listings" | "accounts" }) {
  const [tab, setTab] = useState<"listings" | "accounts">(initialTab);
  return <section className="panel">
    <div className="panel-title"><div><h2>Reports</h2><p className="helper">Review listing and account reports in separate queues. Dashboard count includes both.</p></div></div>
    <div className="filter-tabs"><button type="button" className={tab === "listings" ? "active" : ""} onClick={() => setTab("listings")}>Listing reports</button><button type="button" className={tab === "accounts" ? "active" : ""} onClick={() => setTab("accounts")}>Account reports</button></div>
    {tab === "listings" ? <AdminReportsQueue service={reports} /> : <AccountReportsQueue onUsers={onUsers} />}
  </section>;
}

function AccountReportsQueue({ onUsers }: { onUsers: () => void }) {
  const [filter, setFilter] = useState<AccountReportFilter>("open");
  const [items, setItems] = useState<AccountReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [selectedAction, setSelectedAction] = useState<Record<string, "resolve" | "dismiss" | "warning" | "suspended" | "restored">>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const actionLock = useRef(false);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    const result = await safeServiceCall(() => admin.fetchAccountReports(filter));
    setLoading(false);
    if (result.error) { setItems([]); setError(result.error.message); }
    else setItems(result.data);
  }, [filter]);
  useEffect(() => { void load(); }, [load, version]);
  async function submit(report: AccountReport) {
    const action = selectedAction[report.id] ?? "resolve";
    const reason = (reasons[report.id] ?? "").trim();
    if (reason.length < 3 || reason.length > 1000) { setError("Enter a reason of 3–1000 characters for the chosen report action."); return; }
    if (actionLock.current) return;
    actionLock.current = true; setBusyId(report.id); setError("");
    const result = action === "resolve" || action === "dismiss"
      ? await safeServiceCall(() => admin.resolveAccountReport(report.id, action === "resolve" ? "resolved" : "dismissed", reason))
      : await safeServiceCall(() => admin.moderateUser(report.targetUserId, action === "warning" ? "warning" : action === "suspended" ? "suspended" : "restored", reason));
    if (result.error) { setError(result.error.message); actionLock.current = false; setBusyId(null); return; }
    setReasons(current => { const next = { ...current }; delete next[report.id]; return next; });
    setVersion(value => value + 1); actionLock.current = false; setBusyId(null);
  }
  return <section className="panel">
    <div className="panel-title"><div><h2>Account reports</h2><p className="helper">Review account reports and take a reasoned warning, suspension, restore, resolve, or dismiss action.</p></div><button type="button" className="btn btn-secondary" disabled={loading} onClick={() => setVersion(value => value + 1)}>Refresh</button></div>
    <div className="filter-tabs">{(["open", "resolved", "dismissed", "all"] as AccountReportFilter[]).map(value => <button type="button" key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div>
    {error && <ErrorBlock message={error} />}
    {loading ? <LoadingBlock label="Loading account reports…" /> : items.length === 0 ? <p className="request-filter-empty">No account reports match this filter.</p> : items.map(report => {
      const action = selectedAction[report.id] ?? "resolve";
      const closed = report.status !== "open";
      const busy = busyId === report.id;
      return <article className="request-card" key={report.id}>
        <div><span className={`badge badge-${closed ? "neutral" : "warning"}`}>{report.status}</span><h3>{report.reason.replace(/_/g, " ")}</h3>
          <p><strong>Reported account:</strong> {report.targetName} · {report.targetEmail}</p><p><strong>Reporter:</strong> {report.reporterName} · {dateTime(report.createdAt)}</p>
          {report.details && <p className="request-detail" style={{ whiteSpace: "pre-wrap" }}>{report.details}</p>}
          {closed && <p className="helper">Decision: {report.status} · {dateTime(report.resolvedAt)}{report.resolutionNote ? ` · “${report.resolutionNote}”` : ""}</p>}
        </div>
        <div className="request-actions"><button type="button" className="btn btn-secondary" onClick={onUsers}>Review user accounts</button></div>
        {!closed && <section className="request-cancel">
          <label>Action<select value={action} onChange={event => setSelectedAction(current => ({ ...current, [report.id]: event.target.value as typeof action }))} disabled={busy}>
            <option value="resolve">Resolve report</option><option value="dismiss">Dismiss report</option><option value="warning">Warn reported account</option><option value="suspended">Suspend reported account</option><option value="restored">Restore reported account</option>
          </select></label>
          <label>Reason (required)<textarea value={reasons[report.id] ?? ""} onChange={event => setReasons(current => ({ ...current, [report.id]: event.target.value }))} maxLength={1000} placeholder="Record the decision or moderation reason." disabled={busy} /></label>
          <button type="button" className="btn btn-primary" onClick={() => void submit(report)} disabled={busy || (reasons[report.id] ?? "").trim().length < 3}>{busy ? "Saving…" : action === "resolve" ? "Resolve report" : action === "dismiss" ? "Dismiss report" : action === "warning" ? "Record warning" : action === "suspended" ? "Suspend account" : "Restore account"}</button>
        </section>}
      </article>;
    })}
  </section>;
}

function CategoryAndRulesManager() {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [settings, setSettings] = useState<MarketplaceSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [categorySlug, setCategorySlug] = useState("");
  const [requiresCondition, setRequiresCondition] = useState(true);
  const [categoryActive, setCategoryActive] = useState(true);
  const [categoryReason, setCategoryReason] = useState("");
  const [settingsReason, setSettingsReason] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const actionLock = useRef(false);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    const [categoryResult, settingsResult] = await Promise.all([
      safeServiceCall(() => admin.fetchCategories()),
      safeServiceCall(() => admin.fetchMarketplaceSettings()),
    ]);
    if (categoryResult.error || settingsResult.error) setError(categoryResult.error?.message ?? settingsResult.error?.message ?? "Settings could not be loaded.");
    if (!categoryResult.error) setCategories(categoryResult.data);
    if (!settingsResult.error) setSettings(settingsResult.data);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load, version]);
  function editCategory(category: AdminCategory) {
    setCategoryId(category.id); setCategoryName(category.name); setCategorySlug(category.slug);
    setRequiresCondition(category.requiresCondition); setCategoryActive(category.isActive); setCategoryReason("");
  }
  function resetCategory() { setCategoryId(null); setCategoryName(""); setCategorySlug(""); setRequiresCondition(true); setCategoryActive(true); setCategoryReason(""); }
  async function saveCategory(event: FormEvent) {
    event.preventDefault();
    if (actionLock.current) return;
    actionLock.current = true; setSavingCategory(true); setError(""); setNotice("");
    const result = await safeServiceCall(() => admin.saveCategory({ id: categoryId, name: categoryName, slug: categorySlug, requiresCondition, isActive: categoryActive, reason: categoryReason }));
    if (result.error) { setError(result.error.message); actionLock.current = false; setSavingCategory(false); return; }
    setNotice(`Category “${result.data.name}” saved. Existing listings keep their category link.`); resetCategory(); setVersion(value => value + 1); actionLock.current = false; setSavingCategory(false);
  }
  async function saveSettings(event: FormEvent) {
    event.preventDefault();
    if (!settings || actionLock.current) return;
    actionLock.current = true; setSavingSettings(true); setError(""); setNotice("");
    const result = await safeServiceCall(() => admin.updateMarketplaceSettings(settings, settingsReason));
    if (result.error) { setError(result.error.message); actionLock.current = false; setSavingSettings(false); return; }
    setSettings(result.data); setSettingsReason(""); setNotice("Marketplace rules and numeric limits were saved and audited."); actionLock.current = false; setSavingSettings(false);
  }
  if (loading) return <LoadingBlock label="Loading marketplace categories and rules…" />;
  if (!settings) return <ErrorBlock message={error || "Marketplace settings are unavailable."} onRetry={() => setVersion(value => value + 1)} />;
  const setLimit = (key: keyof MarketplaceSettings["limits"], value: string) => setSettings(current => current ? { ...current, limits: { ...current.limits, [key]: Number(value) } } : current);
  return <section className="admin-settings-layout">
    <div className="panel">
      <div className="panel-title"><div><h2>Categories</h2><p className="helper">Deactivate instead of deleting. Existing listings retain their category ID and history.</p></div><button className="btn btn-secondary" type="button" onClick={() => setVersion(value => value + 1)}>Refresh</button></div>
      {error && <ErrorBlock message={error} />}{notice && <p role="status" className="helper">{notice}</p>}
      <div className="admin-category-list">{categories.map(category => <article className="admin-category-row" key={category.id}><div><strong>{category.name}</strong><small>{category.slug} · {category.isActive ? "Active" : "Inactive"} · {category.requiresCondition ? "Condition required" : "Condition optional"}</small></div><button type="button" className="btn btn-secondary" onClick={() => editCategory(category)}>Edit</button></article>)}</div>
      <form className="form-stack admin-category-form" onSubmit={event => void saveCategory(event)}>
        <h3>{categoryId === null ? "Add category" : `Edit ${categoryName}`}</h3>
        <label>Name<input value={categoryName} minLength={2} maxLength={80} required onChange={event => setCategoryName(event.target.value)} disabled={savingCategory} /></label>
        <label>Slug<input value={categorySlug} minLength={2} maxLength={80} required onChange={event => setCategorySlug(event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))} disabled={savingCategory} /></label>
        <label className="check-row"><input type="checkbox" checked={requiresCondition} onChange={event => setRequiresCondition(event.target.checked)} disabled={savingCategory} />Require condition before publishing</label>
        <label className="check-row"><input type="checkbox" checked={categoryActive} onChange={event => setCategoryActive(event.target.checked)} disabled={savingCategory} />Category active for new listings</label>
        <label>Reason for category change (required)<textarea value={categoryReason} maxLength={1000} onChange={event => setCategoryReason(event.target.value)} disabled={savingCategory} /></label>
        <div className="request-actions"><button className="btn btn-primary" disabled={savingCategory || categoryReason.trim().length < 3}>{savingCategory ? "Saving…" : "Save category"}</button>{categoryId !== null && <button type="button" className="btn btn-ghost" onClick={resetCategory} disabled={savingCategory}>Cancel edit</button>}</div>
      </form>
    </div>
    <form className="panel form-stack" onSubmit={event => void saveSettings(event)}>
      <h2>Marketplace rules and limits</h2>
      <p className="helper">Rules are visible to everyone. Numeric limits are enforced in database functions and storage, not only by this form.</p>
      <label>Marketplace rules<textarea rows={6} maxLength={5000} value={settings.marketplaceRules} onChange={event => setSettings(current => current ? { ...current, marketplaceRules: event.target.value } : current)} disabled={savingSettings} /></label>
      <label>Prohibited items<textarea rows={5} maxLength={5000} value={settings.prohibitedItems} onChange={event => setSettings(current => current ? { ...current, prohibitedItems: event.target.value } : current)} disabled={savingSettings} /></label>
      <div className="admin-limit-grid">
        <label>Photos per listing<input type="number" min={1} max={10} value={settings.limits.maxListingPhotos} onChange={event => setLimit("maxListingPhotos", event.target.value)} disabled={savingSettings} /></label>
        <label>Photo size limit (MB)<input type="number" min={1} max={50} step="0.5" value={(settings.limits.maxPhotoBytes / 1024 / 1024).toFixed(1)} onChange={event => setLimit("maxPhotoBytes", String(Number(event.target.value) * 1024 * 1024))} disabled={savingSettings} /></label>
        <label>Title characters<input type="number" min={3} max={300} value={settings.limits.maxTitleChars} onChange={event => setLimit("maxTitleChars", event.target.value)} disabled={savingSettings} /></label>
        <label>Description characters<input type="number" min={10} max={5000} value={settings.limits.maxDescriptionChars} onChange={event => setLimit("maxDescriptionChars", event.target.value)} disabled={savingSettings} /></label>
        <label>Maximum price (Rs.)<input type="number" min={1} max={9999999999.99} step="0.01" value={settings.limits.maxPrice} onChange={event => setLimit("maxPrice", event.target.value)} disabled={savingSettings} /></label>
        <label>Guarantee options per listing<input type="number" min={1} max={7} value={settings.limits.maxGuaranteeOptions} onChange={event => setLimit("maxGuaranteeOptions", event.target.value)} disabled={savingSettings} /></label>
      </div>
      <label>Reason for settings change (required)<textarea value={settingsReason} maxLength={1000} onChange={event => setSettingsReason(event.target.value)} disabled={savingSettings} /></label>
      <button className="btn btn-primary" disabled={savingSettings || settingsReason.trim().length < 3}>{savingSettings ? "Saving…" : "Save marketplace settings"}</button>
      <small>Last updated: {dateTime(settings.updatedAt)}</small>
    </form>
  </section>;
}

function AuditLog() {
  const [query, setQuery] = useState("");
  const [entity, setEntity] = useState("all");
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    const result = await safeServiceCall(() => admin.fetchAuditLog(query, entity));
    setLoading(false);
    if (result.error) { setError(result.error.message); setItems([]); }
    else setItems(result.data);
  }, [query, entity]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 200); return () => window.clearTimeout(timer); }, [load, version]);
  return <section className="panel">
    <div className="panel-title"><div><h2>Admin audit log</h2><p className="helper">Read-only history: actor, time, affected item, action, and recorded reason.</p></div><button className="btn btn-secondary" type="button" disabled={loading} onClick={() => setVersion(value => value + 1)}>Refresh</button></div>
    <div className="admin-search-row"><label htmlFor="audit-query">Search</label><input id="audit-query" value={query} onChange={event => setQuery(event.target.value)} placeholder="Actor, action, item ID, or reason" /><label htmlFor="audit-entity">Action area</label><select id="audit-entity" value={entity} onChange={event => setEntity(event.target.value)}><option value="all">All</option><option value="listing">Listings</option><option value="user">Users</option><option value="listing_report">Listing reports</option><option value="account_report">Account reports</option><option value="dispute">Disputes</option><option value="category">Categories</option><option value="settings">Settings</option></select></div>
    {error && <ErrorBlock message={error} onRetry={() => setVersion(value => value + 1)} />}
    {loading ? <LoadingBlock label="Searching the audit log…" /> : items.length === 0 ? <p className="request-filter-empty">No audit entries match this search.</p> : <div className="admin-audit-list">{items.map(entry => <article className="admin-audit-entry" key={entry.id}><div><span className="badge badge-neutral">{entry.entityType}</span><strong>{entry.action}</strong><small>{dateTime(entry.createdAt)} · {entry.actorName}</small></div><p><strong>Affected item:</strong> {entry.entityId}</p><p><strong>Reason:</strong> {entry.reason}</p></article>)}</div>}
  </section>;
}
