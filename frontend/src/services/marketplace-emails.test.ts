import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  marketplaceEmailDeliveryMessage,
  sendMarketplaceRequestEmail,
} from "./marketplace-emails";

function fakeClient(result: { data?: unknown; error?: unknown } | Error) {
  const invoke = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return {
    client: { functions: { invoke } } as unknown as SupabaseClient,
    invoke,
  };
}

describe("sendMarketplaceRequestEmail", () => {
  it("invokes the Edge Function with the lifecycle event and request id", async () => {
    const fake = fakeClient({ data: { sent: true, alreadySent: false }, error: null });

    await expect(sendMarketplaceRequestEmail(fake.client, "request-1", "request_submitted"))
      .resolves.toEqual({ status: "sent" });
    expect(fake.invoke).toHaveBeenCalledWith("marketplace-request-emails", {
      body: { requestId: "request-1", eventType: "request_submitted" },
    });
  });

  it("maps deduplicated and in-progress responses without resending client-side", async () => {
    const alreadySent = fakeClient({ data: { sent: true, alreadySent: true }, error: null });
    const inProgress = fakeClient({ data: { sent: false, inProgress: true }, error: null });
    const exhausted = fakeClient({ data: { sent: false, attemptLimit: true }, error: null });

    await expect(sendMarketplaceRequestEmail(alreadySent.client, "r1", "request_cancelled"))
      .resolves.toEqual({ status: "already_sent" });
    await expect(sendMarketplaceRequestEmail(inProgress.client, "r2", "request_cancelled"))
      .resolves.toEqual({ status: "in_progress" });
    await expect(sendMarketplaceRequestEmail(exhausted.client, "r3", "request_cancelled"))
      .resolves.toEqual({ status: "attempt_limit" });
  });

  it("returns a non-fatal failure for missing function/provider responses or thrown calls", async () => {
    const rejected = fakeClient({ data: null, error: new Error("function unavailable") });
    const thrown = fakeClient(new Error("network unavailable"));
    const invalidResponse = fakeClient({ data: { sent: false }, error: null });

    await expect(sendMarketplaceRequestEmail(rejected.client, "r1", "request_submitted"))
      .resolves.toEqual({ status: "failed" });
    await expect(sendMarketplaceRequestEmail(thrown.client, "r2", "request_submitted"))
      .resolves.toEqual({ status: "failed" });
    await expect(sendMarketplaceRequestEmail(invalidResponse.client, "r3", "request_submitted"))
      .resolves.toEqual({ status: "failed" });
  });
});

describe("marketplaceEmailDeliveryMessage", () => {
  it("explains delivery status while keeping the dashboard as the fallback", () => {
    expect(marketplaceEmailDeliveryMessage({ status: "sent" })).toMatch(/sent to the requester/i);
    expect(marketplaceEmailDeliveryMessage({ status: "already_sent" })).toMatch(/already sent/i);
    expect(marketplaceEmailDeliveryMessage({ status: "in_progress" })).toMatch(/being sent/i);
    expect(marketplaceEmailDeliveryMessage({ status: "failed" })).toMatch(/still available in the dashboard/i);
    expect(marketplaceEmailDeliveryMessage({ status: "attempt_limit" })).toMatch(/after several attempts/i);
  });
});
