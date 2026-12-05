import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Ratings the user received and gave.
 *
 * A rating exists only for a completed request and cannot be changed. The
 * other participant's name is shown because the two have completed an
 * exchange; nothing here is public.
 */

import { useRef, useCallback, useEffect, useState } from "react";
import type { Rating, RatingDirection, RatingsService } from "../services/ratings";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const TABS: Array<{ value: RatingDirection; label: string }> = [
  { value: "received", label: "Received" },
  { value: "given", label: "Given" },
];

function dateOnly(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(value),
  );
}

export function ReviewsPanel({ service }: { service: RatingsService }) {
  const [direction, setDirection] = useState<RatingDirection>("received");
  const [items, setItems] = useState<Rating[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    setError("");
    const result = await safeServiceCall(() => service.fetchMyRatings(direction));
    if (version !== loadVersion.current) return;
    if (result.error) {
      setError(result.error.message);
      setItems([]);
    } else {
      setItems(result.data);
    }
    setLoading(false);
  }, [direction, service]);

  useEffect(() => {
    void load();
    return () => { loadVersion.current++; };
  }, [load]);

  if (loading) return <LoadingBlock label="Loading your ratings…" />;
  if (error) return <ErrorBlock message={error} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{direction === "received" ? "Ratings you received" : "Ratings you gave"}</h2>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      <div className="filter-tabs">
        {TABS.map((tab) => (
          <button
            type="button"
            key={tab.value}
            className={direction === tab.value ? "active" : ""}
            onClick={() => setDirection(tab.value)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <p className="request-filter-empty">
          {direction === "received"
            ? "You have not received a rating yet. Ratings can be left once a request is completed."
            : "You have not given a rating yet. Open a completed request to leave one."}
        </p>
      ) : (
        items.map((rating) => (
          <div className="request-card" key={rating.id}>
            <div>
              <span className="badge badge-neutral">{rating.score} / 5</span>
              <h3>{rating.listingTitle}</h3>
              <p>
                {direction === "received" ? `From ${rating.raterName}` : `For ${rating.rateeName}`} ·{" "}
                {dateOnly(rating.createdAt)}
              </p>
              {rating.comment && <small>“{rating.comment}”</small>}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
