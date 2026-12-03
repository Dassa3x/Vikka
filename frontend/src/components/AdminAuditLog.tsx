/**
 * Read-only view of the moderation audit trail (Irushi, Day 1).
 * Every row was written in the same transaction as the decision it records.
 */

import { useCallback, useEffect, useState } from "react";
import type { ModerationLogEntry, ModerationService } from "../services/moderation";
import { ErrorBlock, LoadingBlock } from "./Feedback";

export function AdminAuditLog({ service }: { service: ModerationService }) {
  const [entries, setEntries] = useState<ModerationLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const result = await service.fetchModerationLog();
    if (result.error) {
      setError(result.error.message);
      setEntries([]);
    } else {
      setEntries(result.data);
    }
    setLoading(false);
  }, [service]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingBlock label="Loading the audit log…" />;
  if (error) return <ErrorBlock message={error} onRetry={() => void load()} />;

  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Moderation decisions</h2>
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {entries.length === 0 ? (
        <p className="request-filter-empty">No decisions have been recorded yet.</p>
      ) : (
        <div className="admin-table">
          {entries.map((entry) => (
            <div key={entry.id}>
              <strong>{entry.newStatus === "approved" ? "Approved" : "Rejected"}</strong>
              <span>
                Listing {entry.listingId.slice(0, 8)}… · {entry.previousStatus} → {entry.newStatus}
              </span>
              <span>{new Date(entry.createdAt).toLocaleString()}</span>
              <span>{entry.reason ?? "No reason"}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
