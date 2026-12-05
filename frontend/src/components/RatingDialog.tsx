import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Leave one rating for the other participant of a completed request.
 *
 * The rating is stored by `submit_rating`, which derives the rater and the
 * ratee from the session and the request. Nothing is shown as saved unless
 * the server accepted it.
 */

import { useRef, useState, type FormEvent } from "react";
import { MAX_RATING_COMMENT, RATING_SCORES, type RatingsService } from "../services/ratings";

export function RatingDialog({
  requestId,
  listingTitle,
  otherName,
  service,
  onClose,
  onSaved,
}: {
  requestId: string;
  listingTitle: string;
  otherName: string;
  service: RatingsService;
  onClose: () => void;
  onSaved?: (score: number) => void;
}) {
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (actionLock.current || score === null) return;
    if (!RATING_SCORES.includes(score as 1 | 2 | 3 | 4 | 5) || comment.trim().length > MAX_RATING_COMMENT) { setError("Choose a valid score and shorten your comment."); return; }
    actionLock.current = true;
    setBusy(true);
    setError("");
    const result = await safeServiceCall(() => service.submitRating(requestId, score, comment));
    actionLock.current = false;
    setBusy(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setSaved(true);
    onSaved?.(result.data.score);
  };

  return (
    <div className="form-card form-stack">
      <h2>Rate this exchange</h2>
      <p className="helper">
        “{listingTitle}” with {otherName || "the other participant"}. A rating cannot be changed or removed.
      </p>

      {saved ? (
        <>
          <p role="status">Your rating was saved.</p>
          <div className="request-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="form-stack">
          <fieldset className="rating-field">
            <legend>Score</legend>
            {RATING_SCORES.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="rating-score"
                  value={value}
                  checked={score === value}
                  onChange={() => setScore(value)}
                  disabled={busy}
                />
                {value}
              </label>
            ))}
          </fieldset>
          <label>
            Comment (optional)
            <textarea
              value={comment}
              maxLength={MAX_RATING_COMMENT}
              onChange={(event) => setComment(event.target.value)}
              placeholder="How did the exchange go?"
              disabled={busy}
            />
          </label>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="request-actions">
            <button type="submit" className="btn btn-primary" disabled={busy || score === null}>
              {busy ? "Saving…" : "Save rating"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
