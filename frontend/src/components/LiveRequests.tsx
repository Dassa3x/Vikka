import { RentalAgreementPanel } from "./RentalAgreementPanel";
import { RequestAftercare } from "./CommunityFeatures";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { createRequestsService, canCancelRequest, REQUEST_STATUS_LABELS, cancellationDeadlineIso, formatColomboDateTime, type RequestRecord, type RequestContact, type RequestsService, type RequestActionResult } from "../services/requests";
import { marketplaceEmailDeliveryMessage } from "../services/marketplace-emails";
import type { ServiceResult } from "../services/types";
import type { ListingSummary } from "../services/marketplace";
import { createListingsService } from "../services/listings";
import { RequestDialog } from "./RequestDialog";
import { ErrorBlock, LoadingBlock } from "./Feedback";

export const requestsService = createRequestsService(supabase);

export function RequestEntry({ listing, onLogin }: { listing: ListingSummary; onLogin: () => void }) {
  const [user, setUser] = useState<{ id: string; email_confirmed_at?: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { let active = true; void supabase.auth.getUser().then(({ data }) => { if (active) { setUser(data.user); setReady(true); } }).catch(() => { if (active) setReady(true); }); return () => { active = false; }; }, []);
  if (!ready) return <LoadingBlock label="Checking your account…" />;
  if (!user) return <button className="btn btn-primary" onClick={onLogin}>Log in to send a request</button>;
  if (user.id === listing.sellerId) return <p>This is your listing. Other users can send you requests.</p>;
  if (!user.email_confirmed_at) return <p role="alert">Confirm your email before sending a request.</p>;
  return <><button className="btn btn-primary" onClick={() => setOpen(true)}>{listing.type === "rent" ? "Request rental" : listing.type === "sell" ? "Request to buy" : listing.type === "exchange" ? "Send exchange offer" : "Request this donation"}</button><p className="helper">Contact details are shared only after acceptance. Track the result in Requests Sent.</p>{open && <RequestDialog listing={listing} service={requestsService} onClose={() => setOpen(false)} />}</>;
}

const TYPES: Record<string, string> = { "Rental Bookings": "rent", Purchases: "sell", "Exchange Offers": "exchange", "Donation Requests": "donate" };
export function LiveRequests({ section, service = requestsService }: { section: string; service?: RequestsService }) {
  const [rows, setRows] = useState<RequestRecord[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [emailRetry, setEmailRetry] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Record<string, RequestContact>>({});
  const [agreements, setAgreements] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const lock = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(true);
  const load = useCallback(async (initial = false) => {
    const version = ++generation.current;
    if (initial) setLoading(true);
    try {
    const userResult = await supabase.auth.getUser();
    const result = section === "Requests Sent" ? await service.fetchSentRequests() : section === "Requests Received" ? await service.fetchReceivedRequests() : await service.fetchAllRequests();
    if (!mounted.current || version !== generation.current) return;
    setUserId(userResult.data.user?.id ?? null);
    setContacts({});
    setError(result.error?.message ?? "");
    setRows(result.data ?? []); setLoading(false);
    } catch { if (mounted.current && version === generation.current) { setRows([]); setContacts({}); setLoading(false); setError("Your requests could not be loaded. Please try again."); } }
  }, [section, service]);
  useEffect(() => { mounted.current = true; void load(true); const interval = window.setInterval(() => { if (!lock.current) void load(); }, 30000); return () => { mounted.current = false; generation.current++; window.clearInterval(interval); }; }, [load]);
  async function act(id: string, operation: () => Promise<ServiceResult<RequestActionResult>>) {
    if (lock.current) return;
    lock.current = true; setBusy(id); setError(""); setNotice(""); setEmailRetry(null);
    try {
      const result = await operation();
      if (!mounted.current) return;
      if (result.error) setError(result.error.message);
      else {
        await load();
        const emailDelivery = result.data.emailDelivery;
        const emailMessage = emailDelivery ? ` ${marketplaceEmailDeliveryMessage(emailDelivery)}` : "";
        setEmailRetry(emailDelivery?.status === "failed" && result.data.status === "cancelled" ? id : null);
        setNotice("Saved. " + REQUEST_STATUS_LABELS[result.data.status] + "." + emailMessage);
      }
    } catch { if (mounted.current) setError("The update could not be confirmed. Refresh before trying again."); }
    finally { lock.current = false; if (mounted.current) setBusy(null); }
  }
  async function retryCancellationEmail() {
    const id = emailRetry;
    if (!id || lock.current) return;
    lock.current = true; setBusy(id); setError(""); setNotice("");
    try {
      const result = await service.retryRequestEmail(id, "request_cancelled");
      if (!mounted.current) return;
      if (result.error) setError(result.error.message);
      else {
        setEmailRetry(result.data.status === "failed" ? id : null);
        setNotice(marketplaceEmailDeliveryMessage(result.data));
      }
    } catch {
      if (mounted.current) setError("The confirmation email could not be retried. The request remains in your dashboard.");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  async function contact(id: string) {
    if (lock.current) return;
    lock.current = true; setBusy(id); setError("");
    try { const result = await service.fetchContactDetails(id); if (!mounted.current) return; if (result.error) setError(result.error.message); else setContacts(current => ({ ...current, [id]: result.data })); }
    catch { if (mounted.current) setError("Contact details could not be loaded. Please try again."); }
    finally { lock.current = false; if (mounted.current) setBusy(null); }
  }
  const shown = rows.filter(row => !TYPES[section] || row.requestType === TYPES[section]);
  return <section className="panel"><div className="panel-title"><h2>{section}</h2><button className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => void load(true)}>Refresh</button></div><p className="helper">Updates refresh every 30 seconds. Pending requests do not reserve dates. No online payment is taken.</p>
    {error && <ErrorBlock message={error} onRetry={() => void load(true)} />}{notice && <p role="status">{notice}</p>}
    {emailRetry && <div className="request-live-actions"><button className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => void retryCancellationEmail()}>{busy === emailRetry ? "Retrying email…" : "Retry cancellation email"}</button></div>}
    {loading ? <LoadingBlock /> : !shown.length ? <p>No requests here yet.</p> : shown.map(row => {
      const requester = row.requesterId === userId;
      const owner = row.ownerId === userId;
      const participant = requester || owner;
      const handoverDone = owner ? row.ownerHandoverConfirmedAt : row.requesterHandoverConfirmedAt;
      const returnDone = owner ? row.ownerReturnConfirmedAt : row.requesterReturnConfirmedAt;
      const deadline = cancellationDeadlineIso(row.decidedAt);
      const info = contacts[row.id];
      return <article className="panel request-live-card" key={row.id}><h3>{row.listingTitle}</h3><span className="badge">{REQUEST_STATUS_LABELS[row.status]}</span><p>{row.requestType} · {requester ? "You requested this item" : "Request for your item"}</p>
        {row.startDate && <p>Pickup: {row.startDate} · Return: {row.endDate}</p>}
        {row.agreedPrice !== null && <p>Agreed total: Rs. {row.agreedPrice.toLocaleString("en-LK")}{row.rentalDays ? ` · ${row.rentalDays} days` : ""}</p>}
        {row.selectedGuarantee && <p><strong>Chosen guarantee:</strong> {row.selectedGuarantee}</p>}{row.message && <p>Message: {row.message}</p>}{row.decisionNote && <p>Owner note: {row.decisionNote}</p>}{row.cancellationReason && <p>Cancellation reason: {row.cancellationReason}</p>}
        {row.isOverdue && <p role="status">Return overdue by {row.daysOverdue} days.</p>}
        {row.status === "accepted" && deadline && <p className="helper">Cancellation deadline: {formatColomboDateTime(deadline)}. The first handover confirmation closes cancellation immediately.</p>}
        {participant && <>
          {(row.status === "pending" || canCancelRequest(row, requester)) && <label>Note / cancellation reason (optional)<textarea maxLength={1000} value={notes[row.id] ?? ""} onChange={e => setNotes(current => ({ ...current, [row.id]: e.target.value }))} /></label>}
          {row.requestType === "rent" && row.rentalAgreement && <RentalAgreementPanel agreement={row.rentalAgreement} owner checked={agreements[row.id] ?? false} onChange={owner && row.status === "pending" ? (checked) => setAgreements(current => ({ ...current, [row.id]: checked })) : undefined} disabled={Boolean(busy)} />}
          {owner && row.status === "pending" && row.requestType === "rent" && !row.rentalAgreement && <p role="alert">This older request has no recorded rental agreement. Ask the customer to cancel it and send a new request.</p>}
          <div className="request-live-actions">
            {owner && row.status === "pending" && <><button className="btn btn-primary" disabled={Boolean(busy) || (row.requestType === "rent" && (!row.rentalAgreement || !agreements[row.id]))} onClick={() => void act(row.id, () => service.respondToRequest(row.id, "accepted", notes[row.id], agreements[row.id] === true))}>Accept request</button><button className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => void act(row.id, () => service.respondToRequest(row.id, "rejected", notes[row.id]))}>Decline request</button></>}
            {canCancelRequest(row, requester) && <button className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => { if (window.confirm("Cancel this request?")) void act(row.id, () => service.cancelRequest(row.id, notes[row.id])); }}>Cancel request</button>}
            {row.status === "accepted" && !handoverDone && <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => { if (window.confirm("Confirm only after the item has physically changed hands. This ends cancellation. Continue?")) void act(row.id, () => service.confirmHandover(row.id)); }}>Confirm physical handover</button>}
            {row.status === "handed_over" && row.requestType === "rent" && !returnDone && <button className="btn btn-primary" disabled={Boolean(busy) || (owner && !row.requesterReturnConfirmedAt)} onClick={() => { if (window.confirm(owner ? "Have you received and checked the returned item?" : "Have you physically returned the item?")) void act(row.id, () => service.confirmReturn(row.id)); }}>{owner ? "Confirm returned item received" : "I returned the item"}</button>}
            {["accepted", "handed_over", "completed"].includes(row.status) && <button className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => void contact(row.id)}>Show contact details</button>}
          </div>
          {row.status === "accepted" && handoverDone && <p>Handover recorded on your side. Waiting for the other participant.</p>}
          {row.status === "handed_over" && row.requesterReturnConfirmedAt && !row.ownerReturnConfirmedAt && <p>Return reported; waiting for the owner to check and confirm receipt.</p>}
          {["handed_over", "completed"].includes(row.status) && <RequestAftercare row={row} otherName={(owner ? row.requesterName : row.ownerName) || "the other participant"} />}
          {info && <div className="panel"><strong>{info.fullName || "Participant"}</strong><p>{info.email}</p><p>{info.phoneNumber || "No phone number saved"} (phone not verified)</p>{info.pickupLocation && <p>Meeting place: {info.pickupLocation}</p>}</div>}
        </>}
      </article>;
    })}
  </section>;
}


export function LiveOverview({ onSection }: { onSection: (section: string) => void }) {
  const [counts, setCounts] = useState<number[] | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => { let active = true; setCounts(null); setError("");
    void Promise.all([createListingsService(supabase).fetchOwnListings(), requestsService.fetchAllRequests()]).then(([items, requests]) => {
      if (!active) return;
      if (items.error || requests.error) { setError(items.error?.message ?? requests.error?.message ?? "Could not load summary."); return; }
      setCounts([items.data.listings.length, requests.data.filter(r => r.status === "pending").length, requests.data.filter(r => r.requestType === "rent" && ["accepted", "handed_over"].includes(r.status)).length, requests.data.filter(r => r.status === "completed").length]);
    }).catch(() => { if (active) setError("Could not load your dashboard summary."); });
    return () => { active = false; };
  }, [version]);
  if (error) return <ErrorBlock message={error} onRetry={() => setVersion(v => v + 1)} />;
  if (!counts) return <LoadingBlock />;
  return <><div className="stat-grid">{[["Your listings", "My Listings"], ["Pending requests", "Requests Sent"], ["Active rentals", "Rental Bookings"], ["Completed requests", "Requests Sent"]].map(([label, section], i) => <button className="panel" key={label} onClick={() => onSection(section)}><span>{label}</span><strong>{counts[i]}</strong></button>)}</div><div className="panel"><h2>Your marketplace activity</h2><p>Counts include your sent and received requests. Open the appropriate list to act on them.</p><div className="request-live-actions"><button className="btn btn-secondary" onClick={() => onSection("Requests Sent")}>Requests Sent</button><button className="btn btn-secondary" onClick={() => onSection("Requests Received")}>Requests Received</button><button className="btn btn-secondary" onClick={() => setVersion(v => v + 1)}>Refresh summary</button></div></div></>;
}
