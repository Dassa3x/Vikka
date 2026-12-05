import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { safeServiceCall } from "../lib/safe-service-call";
import { supabase } from "../lib/supabase";
import { createAdminService, type AccountReport, type AccountReportFilter, type AdminCategory, type AdminListing, type AdminUser, type AuditEntry, type MarketplaceSettings, type UserModerationAction } from "../services/admin";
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

const dateTime = (value: string | null | undefined): string => value
  ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Colombo" }).format(new Date(value))
  : "—";
const money = (value: number | null): string => value === null ? "—" : `Rs. ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(value)}`;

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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [history, setHistory] = useState<UserModerationAction[]>([]);
  const [reason, setReason] = useState("");
  const [action, setAction] = useState<"warning" | "suspended" | "restored">("warning");
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  async function search(event?: FormEvent) {
    event?.preventDefault();
    if (query.trim().length < 2) { setError("Enter at least 2 characters to search by name or email."); return; }
    setLoading(true); setError(""); setSelected(null); setHistory([]); setSearched(query.trim());
    const result = await safeServiceCall(() => admin.searchUsers(query));
    setLoading(false);
    if (result.error) { setUsers([]); setError(result.error.message); }
    else setUsers(result.data);
  }
  async function chooseUser(user: AdminUser) {
    setSelected(user); setAction(user.suspended ? "restored" : "warning"); setReason("");
    const result = await safeServiceCall(() => admin.fetchUserModerationActions(user.userId));
    if (result.error) setError(result.error.message); else setHistory(result.data);
  }
  async function saveModeration(event: FormEvent) {
    event.preventDefault();
    if (!selected || actionLock.current) return;
    actionLock.current = true; setBusy(true); setError("");
    const result = await safeServiceCall(() => admin.moderateUser(selected.userId, action, reason));
    if (result.error) { setError(result.error.message); actionLock.current = false; setBusy(false); return; }
    setReason("");
    await search();
    const refreshed = await safeServiceCall(() => admin.fetchUserModerationActions(selected.userId));
    if (!refreshed.error) setHistory(refreshed.data);
    const current = users.find(user => user.userId === selected.userId);
    setSelected(current ? { ...current, suspended: result.data.suspended } : { ...selected, suspended: result.data.suspended });
    actionLock.current = false; setBusy(false);
  }
  const selectedFromResults = selected ? users.find(user => user.userId === selected.userId) ?? selected : null;
  return <section className="panel">
    <div className="panel-title"><div><h2>Users</h2><p className="helper">Search by name or account email. Warnings, suspensions, and restores are recorded with the admin and reason.</p></div></div>
    <form className="admin-search-row" onSubmit={event => void search(event)}><label htmlFor="admin-user-search">Name or email</label><input id="admin-user-search" value={query} onChange={event => setQuery(event.target.value)} minLength={2} maxLength={160} placeholder="Search users" /><button className="btn btn-primary" disabled={loading || query.trim().length < 2}>{loading ? "Searching…" : "Search"}</button></form>
    {error && <ErrorBlock message={error} />}
    {searched && !loading && !error && <p className="helper">Results for “{searched}” ({users.length})</p>}
    {users.map(user => <button type="button" className={`admin-user-result ${selected?.userId === user.userId ? "active" : ""}`} key={user.userId} onClick={() => void chooseUser(user)}>
      <span><strong>{user.fullName}</strong><small>{user.email}</small></span>
      <span>{user.role} · {user.emailConfirmed ? "Email confirmed" : "Unconfirmed"}</span>
      <span className={user.suspended ? "status-suspended" : "status-active"}>{user.suspended ? "Suspended" : "Active"} · {user.warningCount} warning{user.warningCount === 1 ? "" : "s"}</span>
    </button>)}
    {selectedFromResults && <article className="panel admin-user-detail">
      <h3>{selectedFromResults.fullName}</h3><p>{selectedFromResults.email} · {selectedFromResults.role}</p>
      <p><strong>Account:</strong> {selectedFromResults.emailConfirmed ? "Email confirmed" : "Email not confirmed"} · created {dateTime(selectedFromResults.createdAt)} · last sign-in {dateTime(selectedFromResults.lastSignInAt)}</p>
      <p><strong>Status:</strong> {selectedFromResults.suspended ? `Suspended — ${selectedFromResults.suspensionReason ?? "reason recorded"}` : "Active"} · {selectedFromResults.warningCount} warning(s)</p>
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
