import { safeServiceCall } from "../lib/safe-service-call";
/**
 * Report a published listing to the admin team.
 *
 * The report is stored by `submit_listing_report`, which derives the reporter
 * from the session. Nothing is shown as sent unless the server accepted it.
 */

import { useRef, useState, type FormEvent } from "react";
import {
  MAX_REPORT_DETAILS,
  REPORT_REASONS,
  type ReportReason,
  type ReportsService,
} from "../services/reports";

export function ReportDialog({
  listingId,
  listingTitle,
  service,
  loggedIn,
  onLogin,
  onClose,
}: {
  listingId: string;
  listingTitle: string;
  service: Pick<ReportsService, "submitReport">;
  loggedIn: boolean;
  onLogin: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | "">("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (actionLock.current || !loggedIn) return;
    if (!REPORT_REASONS.some(option => option.value === reason) || details.trim().length > MAX_REPORT_DETAILS) { setError("Choose a valid report reason and shorten your description."); return; }
    actionLock.current = true;
    setBusy(true);
    setError("");
    const result = await safeServiceCall(() => service.submitReport(listingId, reason, details));
    actionLock.current = false;
    setBusy(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setSent(true);
  };

  return (
    <div className="form-card form-stack">
      <h2>Report this listing</h2>
      <p className="helper">
        “{listingTitle}”. The admin team reads every report. The seller is not told who reported the listing.
      </p>

      {!loggedIn ? (
        <>
          <p>Log in to report a listing.</p>
          <div className="request-actions">
            <button type="button" className="btn btn-primary" onClick={onLogin}>
              Log in
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : sent ? (
        <>
          <p role="status">Your report was sent. An admin will review it.</p>
          <div className="request-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="form-stack">
          <label>
            Reason
            <select
              value={reason}
              onChange={(event) => setReason(event.target.value as ReportReason | "")}
              disabled={busy}
            >
              <option value="">Select a reason</option>
              {REPORT_REASONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Short description (optional)
            <textarea
              value={details}
              maxLength={MAX_REPORT_DETAILS}
              onChange={(event) => setDetails(event.target.value)}
              placeholder="Add helpful context for the admin team"
              disabled={busy}
            />
          </label>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="request-actions">
            <button type="submit" className="btn btn-primary" disabled={busy || reason === ""}>
              {busy ? "Sending…" : "Send report"}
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
