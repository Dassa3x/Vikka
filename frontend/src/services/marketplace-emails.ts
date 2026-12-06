import type { SupabaseClient } from "@supabase/supabase-js";

export type MarketplaceRequestEmailEvent = "request_submitted" | "request_cancelled";
export type MarketplaceEmailDeliveryStatus = "sent" | "already_sent" | "in_progress" | "failed" | "attempt_limit";

export type MarketplaceEmailDelivery = {
  status: MarketplaceEmailDeliveryStatus;
};

const FAILED: MarketplaceEmailDelivery = { status: "failed" };

/**
 * Ask the authenticated Edge Function to send one request/cancellation email.
 * A delivery failure never rolls back a request lifecycle change that has
 * already committed; the dashboard remains the source of truth.
 */
export async function sendMarketplaceRequestEmail(
  client: SupabaseClient,
  requestId: string,
  eventType: MarketplaceRequestEmailEvent,
): Promise<MarketplaceEmailDelivery> {
  try {
    const { data, error } = await client.functions.invoke<{
      sent?: boolean;
      alreadySent?: boolean;
      inProgress?: boolean;
      attemptLimit?: boolean;
    }>("marketplace-request-emails", {
      body: { requestId, eventType },
    });

    if (error) return FAILED;
    if (data?.alreadySent === true) return { status: "already_sent" };
    if (data?.inProgress === true) return { status: "in_progress" };
    if (data?.attemptLimit === true) return { status: "attempt_limit" };
    if (data?.sent === true) return { status: "sent" };
    return FAILED;
  } catch {
    return FAILED;
  }
}

export function marketplaceEmailDeliveryMessage(delivery: MarketplaceEmailDelivery): string {
  switch (delivery.status) {
    case "sent":
      return "A confirmation email was sent to the requester’s account email.";
    case "already_sent":
      return "A confirmation email was already sent to the requester’s account email.";
    case "in_progress":
      return "The confirmation email is being sent to the requester’s account email.";
    case "failed":
      return "We couldn’t send the confirmation email just now. The request details are still available in the dashboard.";
    case "attempt_limit":
      return "We couldn’t send the confirmation email after several attempts. The request details are still available in the dashboard.";
  }
}
