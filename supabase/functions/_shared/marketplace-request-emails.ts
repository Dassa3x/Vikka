export type MarketplaceRequestEmailEvent = "request_submitted" | "request_cancelled";

export type MarketplaceRequestEmailPayload = {
  recipient_email: string;
  listing_title: string | null;
  listing_type: "rent" | "sell" | "exchange" | "donate";
  listing_location: string | null;
  listing_price: number | string | null;
  listing_price_period: string | null;
  request_message: string | null;
  start_date: string | null;
  end_date: string | null;
  selected_guarantee: string | null;
  submitted_at: string;
  cancelled_at: string | null;
  cancelled_by_requester: boolean | null;
  cancellation_reason: string | null;
  rental_total: number | string | null;
};

export type MarketplaceRequestEmailClaim =
  | { claimed: true; claim_token: string; payload: MarketplaceRequestEmailPayload }
  | { claimed: false; reason: "already_sent" | "in_progress" | "attempt_limit" | string };

export type MarketplaceEmailContent = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export type MarketplaceRequestEmailDependencies = {
  resolveCaller(request: Request): Promise<{ id: string } | null>;
  isConfigured(): boolean;
  claim(requestId: string, eventType: MarketplaceRequestEmailEvent, actorId: string): Promise<MarketplaceRequestEmailClaim>;
  finish(requestId: string, eventType: MarketplaceRequestEmailEvent, claimToken: string, sent: boolean): Promise<boolean>;
  sendEmail(content: MarketplaceEmailContent): Promise<void>;
  onFinalizeError?(error: unknown): void;
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = new Set<MarketplaceRequestEmailEvent>(["request_submitted", "request_cancelled"]);
const LISTING_TYPE_LABELS: Record<MarketplaceRequestEmailPayload["listing_type"], string> = {
  rent: "Rent",
  sell: "Sell",
  exchange: "Exchange",
  donate: "Donate",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorCode(error: unknown): string {
  return isRecord(error) && typeof error.code === "string" ? error.code : "";
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });

const escapeHtml = (value: string): string => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

function displayText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return normalized || null;
}

function priceText(
  value: number | string | null,
  period: string | null,
  listingType?: MarketplaceRequestEmailPayload["listing_type"],
): string | null {
  if (listingType === "donate") return "Free";
  if (listingType === "exchange" && (value === null || value === "" || Number(value) === 0)) return "Open to offers";
  if (value === null || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  const formatted = `Rs. ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(amount)}`;
  const suffix = displayText(period);
  return suffix ? `${formatted} / ${suffix}` : formatted;
}

function formatColomboTimestamp(value: string | null | undefined): string | null {
  if (!value || Number.isNaN(Date.parse(value))) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Colombo",
    timeZoneName: "short",
  }).format(new Date(value));
}

function safeSubjectTitle(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 90) || "your listing";
}

/** Create escaped HTML and plain-text versions without exposing the other party's contact details. */
export function buildMarketplaceRequestEmail(
  eventType: MarketplaceRequestEmailEvent,
  payload: MarketplaceRequestEmailPayload,
): MarketplaceEmailContent {
  const title = displayText(payload.listing_title) ?? "Listing";
  const type = LISTING_TYPE_LABELS[payload.listing_type] ?? "Marketplace";
  const price = priceText(payload.listing_price, payload.listing_price_period, payload.listing_type);
  const location = displayText(payload.listing_location);
  const message = displayText(payload.request_message);
  const submittedAt = formatColomboTimestamp(payload.submitted_at);
  const cancelledAt = formatColomboTimestamp(payload.cancelled_at);
  const startDate = displayText(payload.start_date);
  const endDate = displayText(payload.end_date);
  const guarantee = displayText(payload.selected_guarantee);
  const reason = displayText(payload.cancellation_reason);
  const rentalTotal = priceText(payload.rental_total, null);
  const isCancellation = eventType === "request_cancelled";
  const subject = isCancellation
    ? `Request cancelled: ${safeSubjectTitle(title)}`
    : `Request sent: ${safeSubjectTitle(title)}`;
  const heading = isCancellation ? "Your request was cancelled" : "Your request was sent";
  const explanation = isCancellation
    ? payload.cancelled_by_requester === true
      ? "You cancelled this request. Keep this email for your records."
      : "The listing owner cancelled your request. Keep this email for your records."
    : "Your request is now with the listing owner. The dates are not reserved unless the owner accepts.";
  const rows: Array<[string, string]> = [
    ["Listing", title],
    ["Request type", type],
    ...(location ? [["Location", location] as [string, string]] : []),
    ...(price ? [["Listed price", price] as [string, string]] : []),
    ...(startDate && endDate ? [["Requested dates", `${startDate} to ${endDate}`] as [string, string]] : []),
    ...(rentalTotal ? [["Estimated rental total", rentalTotal] as [string, string]] : []),
    ...(guarantee ? [["Selected guarantee", guarantee] as [string, string]] : []),
    ...(message ? [["Your message", message] as [string, string]] : []),
    ...(isCancellation && cancelledAt ? [["Cancelled", cancelledAt] as [string, string]] : []),
    ...(isCancellation && reason ? [["Cancellation reason", reason] as [string, string]] : []),
    ...(!isCancellation && submittedAt ? [["Sent", submittedAt] as [string, string]] : []),
  ];
  const text = [
    `Vikka.lk — ${heading}`,
    "",
    explanation,
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    "This confirmation was sent to the account email you use with Vikka.lk.",
    "You can also review the request in Dashboard → Requests Sent.",
    "Vikka.lk does not collect payments or arrange the handover.",
  ].join("\n");
  const htmlRows = rows.map(([label, value]) =>
    `<tr><th align="left" style="padding:8px 12px 8px 0;color:#536172;vertical-align:top">${escapeHtml(label)}</th><td style="padding:8px 0;color:#17212b">${escapeHtml(value)}</td></tr>`,
  ).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#f5f7f8;font-family:Arial,sans-serif;color:#17212b"><main style="max-width:620px;margin:28px auto;padding:28px;background:#fff;border-radius:16px"><p style="margin:0 0 18px;color:#16745a;font-weight:700">Vikka.lk</p><h1 style="margin:0 0 12px;font-size:24px">${escapeHtml(heading)}</h1><p style="line-height:1.6">${escapeHtml(explanation)}</p><table style="width:100%;border-collapse:collapse;margin:20px 0">${htmlRows}</table><p style="line-height:1.6;color:#536172">This confirmation was sent to the account email you use with Vikka.lk. You can also review the request in Dashboard → Requests Sent.</p><p style="font-size:13px;color:#758191">Vikka.lk does not collect payments or arrange the handover.</p></main></body></html>`;

  return { to: payload.recipient_email, subject, text, html };
}

/** Authenticated, idempotent entry point used by the marketplace request service. */
export function createMarketplaceRequestEmailHandler(deps: MarketplaceRequestEmailDependencies) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "POST") return json(405, { error: "Use POST" });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json(400, { error: "Request body must be JSON" });
    }

    const requestId = isRecord(body) ? body.requestId : null;
    const eventType = isRecord(body) ? body.eventType : null;
    if (typeof requestId !== "string" || !UUID.test(requestId)) {
      return json(400, { error: "requestId must be a valid UUID" });
    }
    if (typeof eventType !== "string" || !EVENTS.has(eventType as MarketplaceRequestEmailEvent)) {
      return json(400, { error: "Unsupported request email event" });
    }

    let caller: { id: string } | null;
    try {
      caller = await deps.resolveCaller(request);
    } catch {
      return json(401, { error: "Sign in to continue" });
    }
    if (!caller) return json(401, { error: "Sign in to continue" });
    if (!deps.isConfigured()) return json(503, { error: "Marketplace email delivery is not configured." });

    const event = eventType as MarketplaceRequestEmailEvent;
    let claim: MarketplaceRequestEmailClaim;
    try {
      claim = await deps.claim(requestId, event, caller.id);
    } catch (error) {
      if (errorCode(error) === "42501") return json(403, { error: "You cannot send an email for this request." });
      if (errorCode(error) === "P0002") return json(404, { error: "Request not found." });
      return json(500, { error: "The email could not be prepared." });
    }

    if (!claim.claimed) {
      if (claim.reason === "already_sent") return json(200, { sent: true, alreadySent: true });
      if (claim.reason === "in_progress") return json(200, { sent: false, inProgress: true });
      if (claim.reason === "attempt_limit") return json(200, { sent: false, attemptLimit: true });
      return json(503, { sent: false, error: "Email delivery could not be started. Please use the dashboard as your reference." });
    }

    const content = buildMarketplaceRequestEmail(event, claim.payload);
    try {
      await deps.sendEmail(content);
    } catch {
      try {
        await deps.finish(requestId, event, claim.claim_token, false);
      } catch (finalizeError) {
        deps.onFinalizeError?.(finalizeError);
      }
      return json(502, { sent: false, error: "The confirmation email could not be delivered. Your dashboard still has the request details." });
    }

    try {
      await deps.finish(requestId, event, claim.claim_token, true);
    } catch (error) {
      // The provider accepted the email. Do not report a delivery failure or
      // encourage an immediate resend; the existing lease stays deduplicated
      // for ten minutes in case the delivery record could not be finalized.
      deps.onFinalizeError?.(error);
    }

    return json(200, { sent: true, alreadySent: false });
  };
}
