import { useEffect, useState } from "react";
import { safeServiceCall } from "../lib/safe-service-call";
import { supabase } from "../lib/supabase";
import { createAdminService, type ModerationStatus } from "../services/admin";

const adminService = createAdminService(supabase);
const when = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Colombo" }).format(new Date(value));

export function AccountModerationNotice() {
  const [status, setStatus] = useState<ModerationStatus | null>(null);
  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await safeServiceCall(() => adminService.fetchMyModerationStatus());
      if (active && !result.error) setStatus(result.data);
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  if (!status || (!status.suspended && status.warnings.length === 0)) return null;
  return <aside className={`account-moderation-notice ${status.suspended ? "is-suspended" : "has-warning"}`} aria-label="Account moderation notices" role="status">
    {status.suspended && <div><strong>Marketplace access suspended</strong><p>{status.suspension?.reason ?? "Your account is temporarily suspended from new marketplace activity."}</p>{status.suspension?.created_at && <small>Recorded {when(status.suspension.created_at)}. Your existing requests and transaction aftercare remain available.</small>}</div>}
    {status.warnings.length > 0 && <div><strong>Account warning{status.warnings.length === 1 ? "" : "s"}</strong>{status.warnings.map(warning => <p key={warning.id}>{warning.reason} <small>· {when(warning.created_at)}</small></p>)}</div>}
  </aside>;
}
