import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Admin pending queue and listing review (Irushi, Day 1).
 *
 * The queue shows pending listings with their photos. Approve and reject call
 * the moderation service, which calls the database functions that write the
 * decision and the audit row together. A success message is only shown after
 * the database confirmed the decision.
 */

import { useRef, useCallback, useEffect, useState } from "react";
import { formatPrice } from "../services/marketplace";
import {
  MAX_REJECTION_REASON,
  type ModerationDecision,
  type ModerationService,
  type PendingListing,
} from "../services/moderation";
import { ErrorBlock, LoadingBlock, PhotoLoadNotice } from "./Feedback";

const formatLkrAmount = (amount: number) => `Rs. ${amount.toLocaleString("en-LK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function relativeTime(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <div className="summary-rows">
      {rows.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

export function AdminPendingQueue({
  service,
  currentUserId,
  onDecision,
}: {
  service: ModerationService;
  currentUserId: string | null;
  onDecision?: (listingId: string, decision: ModerationDecision) => void;
}) {
  const [items, setItems] = useState<PendingListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState<ModerationDecision | null>(null);
  const actionLock = useRef(false);
  const [notice, setNotice] = useState("");

  const loadVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError("");
    const result = await safeServiceCall(() => service.fetchPendingListings());
    if (version !== loadVersion.current) return;
    if (result.error) {
      setLoadError(result.error.message);
      setItems([]);
      setPhotoError("");
    } else {
      setItems(result.data.listings);
      setPhotoError(result.data.photoError?.message ?? "");
    }
    setLoading(false);
  }, [service]);

  useEffect(() => {
    void load();
    return () => { loadVersion.current++; };
  }, [load]);

  const selected = items.find((item) => item.id === selectedId) ?? null;
  const isOwnListing = Boolean(selected && currentUserId && selected.sellerId === currentUserId);

  const open = (listing: PendingListing) => {
    setSelectedId(listing.id);
    setReason("");
    setActionError("");
    setNotice("");
  };

  const decide = async (decision: ModerationDecision) => {
    if (!selected || actionLock.current) return;
    actionLock.current = true;

    setBusy(decision);
    setActionError("");

    const result =
      decision === "approved"
        ? await safeServiceCall(() => service.approveListing(selected.id))
        : await safeServiceCall(() => service.rejectListing(selected.id, reason));

    actionLock.current = false;
    setBusy(null);

    if (result.error) {
      setActionError(result.error.message);
      return;
    }

    setItems((current) => current.filter((item) => item.id !== selected.id));
    setSelectedId(null);
    setReason("");
    setNotice(
      decision === "approved"
        ? selected.listingFeeStatus === "fee_due" && selected.listingFeeAmount > 0
          ? `"${selected.title}" is approved but remains private as “Approved — Awaiting Payment” until its ${formatLkrAmount(selected.listingFeeAmount)} LKR fee is verified.`
          : `"${selected.title}" is approved and published with no listing fee due.`
        : `"${selected.title}" was rejected. The seller can see the reason and no payment is requested.`,
    );
    onDecision?.(selected.id, decision);
  };

  if (loading) return <LoadingBlock label="Loading the approval queue…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  if (selected) {
    return (
      <section className="admin-review-grid" aria-label="Listing review">
        <div className="admin-review-main">
          <header className="admin-review-heading">
            <button type="button" className="back-link" onClick={() => setSelectedId(null)}>
              ← Back to approval queue
            </button>
            <h1>{selected.title}</h1>
            <p className="review-submitted-by">
              <span>Submitted by</span>
              <strong>{selected.sellerName || "Unknown seller"}</strong>
            </p>
          </header>

          {selected.photos.length > 0 ? (
            <div className="review-images">
              {selected.photos.map((photo) => (
                <img key={photo.id} src={photo.url} alt={`Submitted photo of ${selected.title}`} />
              ))}
            </div>
          ) : selected.photosFailed ? (
            <ErrorBlock
              message={`${photoError || "The photos could not be loaded."} This listing is not shown as submitted without photos.`}
              onRetry={() => void load()}
            />
          ) : (
            <p className="error-text">This listing was submitted without photos.</p>
          )}

          <section className="panel admin-review-section" aria-labelledby="review-details-heading">
            <h2 id="review-details-heading">Listing details</h2>
            <Rows
              rows={[
                ["Listing type", selected.typeLabel],
                ["Category", selected.categoryName],
                ["Condition", selected.condition || "Not stated"],
                ["Location", selected.location],
                ["Public listing terms", formatPrice(selected)],
                ["Estimated item value", selected.type === "exchange" && selected.estimatedItemValue !== null ? `${formatLkrAmount(selected.estimatedItemValue)} LKR (separate from cash terms)` : "Not applicable"],
                ["Fee basis", selected.listingFeeBasis === null ? "Not charged (donation or legacy exemption)" : `${formatLkrAmount(selected.listingFeeBasis)} LKR${selected.type === "rent" ? " per day; one-time fee" : selected.type === "exchange" ? " estimated item value" : " asking price"}`],
                ["Separate Vikka listing fee", selected.listingFeeStatus === "fee_due" ? `${formatLkrAmount(selected.listingFeeAmount)} LKR after approval; remains private until verified` : selected.listingFeeStatus === "free_reserved" ? "Rs. 0 — first-free benefit reserved; publishes if approved" : selected.listingFeeStatus === "donation" ? "Rs. 0 — donations are always free" : "Rs. 0 — grandfathered; no retroactive charge"],
                ["Submitted", relativeTime(selected.createdAt)],
              ]}
            />
          </section>

          <section className="panel admin-review-section review-description" aria-labelledby="review-description-heading">
            <div className="review-description-intro">
              <h2 id="review-description-heading">Description</h2>
              <p className="helper">Details provided by the seller about this item.</p>
            </div>
            <p className="review-description-copy">
              {selected.description || "The seller did not provide a description."}
            </p>
          </section>

          <section className="panel admin-review-section" aria-labelledby="review-guarantee-heading">
            <h2 id="review-guarantee-heading">Guarantee options</h2>
            {selected.guaranteeOptions.length === 0 ? (
              <p className="helper">The seller did not offer any guarantee option.</p>
            ) : (
              selected.guaranteeOptions.map((option) => (
                <div className="safe-option" key={option}>
                  <span>{option}</span>
                  <span className="badge badge-warning">Check against the safety rules</span>
                </div>
              ))
            )}
          </section>
        </div>

        <aside className="admin-review-aside" aria-label="Review decision">
          <div className="panel sticky admin-review-decision">
            <h2>Decision</h2>

            {isOwnListing && (
              <p className="error-text" role="alert">
                This is your own listing. An admin cannot approve or reject their own item.
              </p>
            )}

            {selected.photosFailed && (
              <p className="error-text" role="alert">
                The photos could not be loaded, so this listing cannot be reviewed yet. Load them first.
              </p>
            )}

            <label>
              Reason (required to reject)
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={MAX_REJECTION_REASON}
                placeholder="Explain what the seller must change"
                disabled={isOwnListing || busy !== null}
              />
            </label>

            {actionError && (
              <p className="error-text" role="alert">
                {actionError}
              </p>
            )}

            <button
              type="button"
              className="btn btn-primary full"
              onClick={() => void decide("approved")}
              disabled={isOwnListing || busy !== null || selected.photosFailed}
            >
              {busy === "approved" ? "Approving…" : "Approve listing"}
            </button>
            <button
              type="button"
              className="btn btn-danger full"
              onClick={() => void decide("rejected")}
              disabled={isOwnListing || busy !== null || selected.photosFailed || reason.trim().length === 0}
            >
              {busy === "rejected" ? "Rejecting…" : "Reject listing"}
            </button>
          </div>
        </aside>
      </section>
    );
  }

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{items.length} pending listings</h2>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {notice && (
        <div className="toast-inline" role="status">
          {notice}
        </div>
      )}

      {photoError && (
        <PhotoLoadNotice
          message={`${photoError} Listings whose photos are missing are marked “Photo unavailable”.`}
          onRetry={() => void load()}
        />
      )}

      {items.length === 0 ? (
        <p className="request-filter-empty">Nothing is waiting for approval.</p>
      ) : (
        items.map((item) => (
          <button type="button" className="approval-row" onClick={() => open(item)} key={item.id}>
            {item.photos[0] ? (
              <img src={item.photos[0].url} alt="" />
            ) : (
              <span className="approval-thumb-empty" aria-hidden="true">
                {item.photosFailed ? "Photo unavailable" : "No photo"}
              </span>
            )}
            <div>
              <strong>{item.title}</strong>
              <span>
                {item.typeLabel} · {item.location} · {relativeTime(item.createdAt)}
              </span>
            </div>
            <span className="badge badge-warning">Pending</span>
          </button>
        ))
      )}
    </section>
  );
}
