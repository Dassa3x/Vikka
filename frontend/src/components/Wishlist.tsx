import { useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { createWishlistService, type WishlistItem, type WishlistService } from "../services/wishlist";
import { formatPrice } from "../services/marketplace";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const api = createWishlistService(supabase);

// A keyed subtree discards private rows and pending operations on account changes.
function WishlistAccount({ children, onLogin }: { children: (id: string) => ReactNode; onLogin: () => void }) {
  const [account, setAccount] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let changed = false;
    setAccount(undefined); setError(false);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      changed = true;
      if (active) { setError(false); setAccount(session?.user.id ?? null); }
    });
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!active || changed) return;
      if (error && error.name !== "AuthSessionMissingError") setError(true);
      setAccount(data.user?.id ?? null);
    }).catch(() => { if (active && !changed) { setError(true); setAccount(null); } });
    return () => { active = false; subscription.unsubscribe(); };
  }, [retry]);
  if (error) return <ErrorBlock message="Your account could not be checked." onRetry={() => setRetry(v => v + 1)} />;
  if (account === undefined) return <LoadingBlock label="Loading wishlist…" />;
  if (!account) return <button className="btn btn-secondary" onClick={onLogin}>Log in to use your wishlist</button>;
  return <div key={account}>{children(account)}</div>;
}

function useWishlist(service: WishlistService) {
  const [rows, setRows] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);
  const alive = useRef(true);
  const lock = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setNotice("");
    void service.fetchWishlist().then(result => {
      if (!active) return;
      setRows(result.data ?? []); setError(result.error?.message ?? ""); setLoading(false);
    }).catch(() => { if (active) { setRows([]); setError("Your wishlist could not be loaded."); setLoading(false); } });
    return () => { active = false; };
  }, [service, version]);
  async function change(id: string, saved: boolean) {
    if (lock.current || loading) return;
    lock.current = true; setBusy(id); setError(""); setNotice("");
    try {
      const result = await (saved ? service.remove(id) : service.save(id));
      if (!alive.current) return;
      if (result.error) { setError(result.error.message); return; }
      if (result.data.saved !== !saved) { setError("The wishlist change could not be confirmed. Refresh and try again."); return; }
      const fresh = await service.fetchWishlist();
      if (!alive.current) return;
      if (fresh.error) { setError("Your change was saved, but the wishlist could not be refreshed. Try again."); return; }
      setRows(fresh.data); setNotice(saved ? "Removed from wishlist." : "Saved to wishlist.");
    } catch { if (alive.current) setError("The wishlist update could not be confirmed. Refresh before trying again."); }
    finally { if (alive.current) { lock.current = false; setBusy(null); } }
  }
  return { rows, loading, error, busy, notice, change, retry: () => setVersion(v => v + 1) };
}

function SaveControl({ listingId, service }: { listingId: string; service: WishlistService }) {
  const state = useWishlist(service);
  const saved = state.rows.some(row => row.listingId === listingId);
  return <div className="wishlist-control">
    {state.loading ? <LoadingBlock label="Loading wishlist…" /> : <button className="btn btn-secondary" aria-pressed={saved} disabled={Boolean(state.busy) || Boolean(state.error)} onClick={() => void state.change(listingId, saved)}>{state.busy ? "Saving…" : saved ? "Remove from wishlist" : "Save to wishlist"}</button>}
    {state.error && <ErrorBlock message={state.error} onRetry={state.busy ? undefined : state.retry} />}
    {state.notice && <p role="status">{state.notice}</p>}
  </div>;
}
export function WishlistButton({ listingId, onLogin, service = api }: { listingId: string; onLogin: () => void; service?: WishlistService }) {
  return <WishlistAccount onLogin={onLogin}>{() => <SaveControl key={listingId} listingId={listingId} service={service} />}</WishlistAccount>;
}
function SavedListings({ service, openItem, browse }: { service: WishlistService; openItem: (id: string) => void; browse: () => void }) {
  const state = useWishlist(service);
  return <section className="panel"><div className="panel-title"><h2>Your wishlist</h2><button className="btn btn-secondary" disabled={state.loading || Boolean(state.busy)} onClick={state.retry}>Refresh wishlist</button></div>
    {state.loading ? <LoadingBlock label="Loading saved listings…" /> : <>
      {!state.error && !state.rows.length && <div className="state-block"><h3>Your wishlist is empty</h3><p>Open a listing and select Save to wishlist to keep it here.</p><button className="btn btn-primary" onClick={browse}>Browse listings</button></div>}
      <div className="wishlist-grid">{state.rows.map(item => <article className="wishlist-item" key={item.listingId}><h3>{item.title}</h3><p>{item.type.toUpperCase()} · {item.location}</p><strong>{formatPrice({ type: item.type, price: item.price ?? 0, pricePeriod: item.pricePeriod })}</strong>
        {item.listingStatus !== "approved" && <p className="helper">Currently unavailable. You can still remove this saved item.</p>}
        <div className="request-live-actions">{item.listingStatus === "approved" && <button className="btn btn-secondary" onClick={() => openItem(item.listingId)}>View listing</button>}<button className="btn btn-secondary" disabled={Boolean(state.busy)} onClick={() => void state.change(item.listingId, true)} aria-label={`Remove ${item.title} from wishlist`}>{state.busy === item.listingId ? "Removing…" : "Remove"}</button></div>
      </article>)}</div>
    </>}
    {state.error && <ErrorBlock message={state.error} onRetry={state.busy ? undefined : state.retry} />}{state.notice && <p role="status">{state.notice}</p>}
  </section>;
}
export function WishlistPage({ openItem, browse, onLogin, service = api }: { openItem: (id: string) => void; browse: () => void; onLogin: () => void; service?: WishlistService }) {
  return <WishlistAccount onLogin={onLogin}>{() => <SavedListings service={service} openItem={openItem} browse={browse} />}</WishlistAccount>;
}
