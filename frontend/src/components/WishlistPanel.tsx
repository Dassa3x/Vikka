/**
 * Listings the user saved.
 *
 * A listing that stopped being published stays in the list and is marked as
 * unavailable; the user removes it when they want to.
 */

import { useCallback, useEffect, useState } from "react";
import { formatPrice } from "../services/marketplace";
import type { WishlistItem, WishlistService } from "../services/wishlist";
import { ErrorBlock, LoadingBlock } from "./Feedback";

function savedOn(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(value),
  );
}

export function WishlistPanel({
  service,
  onOpen,
}: {
  service: WishlistService;
  onOpen: (listingId: string) => void;
}) {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const result = await service.fetchWishlist();
    if (result.error) {
      setLoadError(result.error.message);
      setItems([]);
    } else {
      setItems(result.data);
    }
    setLoading(false);
  }, [service]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (item: WishlistItem) => {
    if (busyId) return;
    setBusyId(item.listingId);
    setActionError("");
    const result = await service.remove(item.listingId);
    setBusyId(null);
    if (result.error) {
      setActionError(result.error.message);
      return;
    }
    setItems((current) => current.filter((row) => row.listingId !== item.listingId));
  };

  if (loading) return <LoadingBlock label="Loading your wishlist…" />;
  if (loadError) return <ErrorBlock message={loadError} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Saved listings</h2>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {actionError && (
        <p className="error-text" role="alert">
          {actionError}
        </p>
      )}

      {items.length === 0 ? (
        <p className="request-filter-empty">You have not saved any listing yet.</p>
      ) : (
        items.map((item) => {
          const available = item.listingStatus === "approved";
          return (
            <div className="request-card" key={item.listingId}>
              <div>
                <span className={`badge badge-${available ? "success" : "neutral"}`}>
                  {available ? "Available" : "No longer available"}
                </span>
                <h3>{item.title}</h3>
                <p>
                  {formatPrice({ type: item.type, price: item.price ?? 0, pricePeriod: item.pricePeriod })}
                  {item.location ? ` · ${item.location}` : ""} · saved {savedOn(item.savedAt)}
                </p>
              </div>
              <div className="request-actions">
                {available && (
                  <button type="button" className="btn btn-secondary" onClick={() => onOpen(item.listingId)}>
                    Open listing
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void remove(item)}
                  disabled={busyId === item.listingId}
                >
                  Remove
                </button>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
