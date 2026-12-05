import { useRef, useState, type FormEvent } from "react";
import { safeServiceCall } from "../lib/safe-service-call";
import {
  ACCOUNT_REPORT_REASONS,
  MAX_REPORT_DETAILS,
  type AccountReportReason,
  type ReportsService,
} from "../services/reports";

export function AccountReportDialog({
  userId,
  userName,
  service,
  loggedIn,
  onLogin,
  onClose,
}: {
  userId: string;
  userName?: string;
  service: Pick<ReportsService, "submitAccountReport">;
  loggedIn: boolean;
  onLogin: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<AccountReportReason | "">("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const actionLock = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (actionLock.current || !loggedIn) return;
    if (!reason || details.trim().length > MAX_REPORT_DETAILS) {
      setError("Choose a reason and shorten the report details.");
      return;
    }
    actionLock.current = true;
    setBusy(true);
    setError("");
    const result = await safeServiceCall(() => service.submitAccountReport(userId, reason, details));
    actionLock.current = false;
    setBusy(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setSent(true);
  }

  return (
    <section className="form-card form-stack" aria-label="Report account">
      <h2>Report this account</h2>
      <p className="helper">
        {userName ? `About ${userName}. ` : ""}The report is private to you and the moderation team. The reported person is not told who submitted it.
      </p>
      {!loggedIn ? (
        <>
          <p>Log in to report an account.</p>
          <div className="request-actions">
            <button type="button" className="btn btn-primary" onClick={onLogin}>Log in</button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          </div>
        </>
      ) : sent ? (
        <>
          <p role="status">Your report was sent to the admin team.</p>
          <div className="request-actions"><button type="button" className="btn btn-primary" onClick={onClose}>Close</button></div>
        </>
      ) : (
        <form className="form-stack" onSubmit={event => void submit(event)}>
          <label>
            Reason
            <select value={reason} onChange={event => setReason(event.target.value as AccountReportReason | "")} disabled={busy}>
              <option value="">Select a reason</option>
              {ACCOUNT_REPORT_REASONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label>
            Details (optional)
            <textarea value={details} maxLength={MAX_REPORT_DETAILS} onChange={event => setDetails(event.target.value)} disabled={busy} placeholder="Add relevant context for the admin team" />
          </label>
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className="request-actions">
            <button type="submit" className="btn btn-primary" disabled={busy || !reason}>{busy ? "Sending…" : "Send report"}</button>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}
