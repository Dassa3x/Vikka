// Sends request-submitted and request-cancelled confirmations to the
// requester's account email. The browser never receives the service-role key
// or Resend credentials. The shared handler validates the caller and claims a
// deduplicated delivery before sending.

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createMarketplaceRequestEmailHandler,
  type MarketplaceRequestEmailClaim,
  type MarketplaceRequestEmailEvent,
} from "../_shared/marketplace-request-emails.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const resendApiKey = Deno.env.get("RESEND_API_KEY")?.trim() ?? "";
const fromEmail = Deno.env.get("MARKETPLACE_EMAIL_FROM")?.trim() ?? "";

if (!supabaseUrl || !anonKey || !serviceRoleKey) {
  throw new Error("Supabase environment variables are missing.");
}

const service = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(createMarketplaceRequestEmailHandler({
  async resolveCaller(request) {
    const authorization = request.headers.get("Authorization");
    if (!authorization) return null;
    const caller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await caller.auth.getUser();
    if (error || !data.user) return null;
    return { id: data.user.id };
  },

  isConfigured() {
    return Boolean(resendApiKey && fromEmail);
  },

  async claim(requestId, eventType: MarketplaceRequestEmailEvent, actorId) {
    const { data, error } = await service.rpc("claim_marketplace_request_email", {
      p_request_id: requestId,
      p_event_type: eventType,
      p_actor_id: actorId,
    });
    if (error) throw error;
    return data as MarketplaceRequestEmailClaim;
  },

  async finish(requestId, eventType, claimToken, sent) {
    const { data, error } = await service.rpc("finish_marketplace_request_email", {
      p_request_id: requestId,
      p_event_type: eventType,
      p_claim_token: claimToken,
      p_sent: sent,
    });
    if (error) throw error;
    return data === true;
  },

  async sendEmail(content) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [content.to],
        subject: content.subject,
        text: content.text,
        html: content.html,
      }),
    });
    if (!response.ok) {
      // Avoid exposing provider response bodies (which can contain account or
      // configuration details) to the browser or logs.
      throw new Error(`Email provider returned HTTP ${response.status}`);
    }
  },

  onFinalizeError(error) {
    console.error("Could not record marketplace email delivery result", error);
  },
}));
