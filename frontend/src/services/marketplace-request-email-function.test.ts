import { describe, expect, it, vi } from "vitest";
import {
  buildMarketplaceRequestEmail,
  createMarketplaceRequestEmailHandler,
  type MarketplaceRequestEmailClaim,
  type MarketplaceRequestEmailDependencies,
  type MarketplaceRequestEmailPayload,
} from "../../../supabase/functions/_shared/marketplace-request-emails";

const REQUEST_ID = "c2000000-0000-4000-8000-000000000001";
const claim: MarketplaceRequestEmailClaim = {
  claimed: true,
  claim_token: "c2000000-0000-4000-8000-000000000099",
  payload: {
    recipient_email: "customer@example.test",
    listing_title: "Camera",
    listing_type: "rent",
    listing_location: "Malabe",
    listing_price: 500,
    listing_price_period: "day",
    request_message: "Can I collect after lectures?",
    start_date: "2026-12-10",
    end_date: "2026-12-12",
    selected_guarantee: "Visual check only",
    submitted_at: "2026-12-03T08:00:00Z",
    cancelled_at: null,
    cancelled_by_requester: null,
    cancellation_reason: null,
    rental_total: 1000,
  },
};

function makeDependencies(overrides: Partial<MarketplaceRequestEmailDependencies> = {}) {
  const deps: MarketplaceRequestEmailDependencies = {
    resolveCaller: vi.fn(async () => ({ id: "requester-id" })),
    isConfigured: vi.fn(() => true),
    claim: vi.fn(async () => claim),
    finish: vi.fn(async () => true),
    sendEmail: vi.fn(async () => undefined),
    ...overrides,
  };
  return deps;
}

function post(eventType: string = "request_submitted", requestId: string = REQUEST_ID) {
  return new Request("https://example.test", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" },
    body: JSON.stringify({ requestId, eventType }),
  });
}

describe("buildMarketplaceRequestEmail", () => {
  it("includes request details, local timestamps and the requester as the sole recipient", () => {
    const email = buildMarketplaceRequestEmail("request_submitted", claim.payload);

    expect(email.to).toBe("customer@example.test");
    expect(email.subject).toBe("Request sent: Camera");
    expect(email.text).toContain("Request type: Rent");
    expect(email.text).toContain("Requested dates: 2026-12-10 to 2026-12-12");
    expect(email.text).toContain("Estimated rental total: Rs. 1,000");
    expect(email.text).toContain("Can I collect after lectures?");
    expect(email.text).toContain("Dashboard → Requests Sent");
  });

  it.each([
    ["rent", "Rent"],
    ["sell", "Sell"],
    ["exchange", "Exchange"],
    ["donate", "Donate"],
  ] as const)("includes the %s marketplace request type", (listingType, label) => {
    const email = buildMarketplaceRequestEmail("request_submitted", {
      ...claim.payload,
      listing_type: listingType,
      listing_price: listingType === "donate" ? 0 : null,
      listing_price_period: null,
    });
    expect(email.text).toContain(`Request type: ${label}`);
    if (listingType === "donate") expect(email.text).toContain("Listed price: Free");
    if (listingType === "exchange") expect(email.text).toContain("Listed price: Open to offers");
  });

  it("describes who cancelled and escapes untrusted listing, message and reason text in HTML", () => {
    const payload: MarketplaceRequestEmailPayload = {
      ...claim.payload,
      listing_title: '<img src=x onerror="alert(1)">',
      request_message: "<script>not html</script>",
      cancelled_at: "2026-12-03T10:00:00Z",
      cancelled_by_requester: false,
      cancellation_reason: "Owner asked <please> cancel",
    };
    const email = buildMarketplaceRequestEmail("request_cancelled", payload);

    expect(email.subject).toBe("Request cancelled: <img src=x onerror=\"alert(1)\">");
    expect(email.text).toContain("The listing owner cancelled your request.");
    expect(email.text).toContain("Cancellation reason: Owner asked <please> cancel");
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;not html&lt;/script&gt;");
  });
});

describe("createMarketplaceRequestEmailHandler", () => {
  it("authenticates before claiming and sends the service-built recipient message", async () => {
    const deps = makeDependencies();
    const handler = createMarketplaceRequestEmailHandler(deps);
    const response = await handler(post());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: true, alreadySent: false });
    expect(deps.claim).toHaveBeenCalledWith(REQUEST_ID, "request_submitted", "requester-id");
    expect(deps.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "customer@example.test" }));
    expect(deps.finish).toHaveBeenCalledWith(REQUEST_ID, "request_submitted", claim.claim_token, true);
  });

  it("blocks unauthenticated requests and missing provider configuration", async () => {
    const unauthenticated = makeDependencies({ resolveCaller: vi.fn(async () => null) });
    const unauthorizedResponse = await createMarketplaceRequestEmailHandler(unauthenticated)(post());
    expect(unauthorizedResponse.status).toBe(401);
    expect(unauthenticated.claim).not.toHaveBeenCalled();

    const unconfigured = makeDependencies({ isConfigured: vi.fn(() => false) });
    const unconfiguredResponse = await createMarketplaceRequestEmailHandler(unconfigured)(post());
    expect(unconfiguredResponse.status).toBe(503);
    expect(unconfigured.claim).not.toHaveBeenCalled();
  });

  it("does not send duplicates", async () => {
    const deps = makeDependencies({ claim: vi.fn(async () => ({ claimed: false as const, reason: "already_sent" })) });
    const response = await createMarketplaceRequestEmailHandler(deps)(post("request_cancelled"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: true, alreadySent: true });
    expect(deps.sendEmail).not.toHaveBeenCalled();
    expect(deps.finish).not.toHaveBeenCalled();
  });

  it("records provider failures without changing the successful marketplace action", async () => {
    const deps = makeDependencies({ sendEmail: vi.fn(async () => { throw new Error("provider unavailable"); }) });
    const response = await createMarketplaceRequestEmailHandler(deps)(post());

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ sent: false });
    expect(deps.finish).toHaveBeenCalledWith(REQUEST_ID, "request_submitted", claim.claim_token, false);
  });

  it("rejects malformed requests and honors preflight without calling dependencies", async () => {
    const deps = makeDependencies();
    const handler = createMarketplaceRequestEmailHandler(deps);

    expect((await handler(new Request("https://example.test", { method: "GET" }))).status).toBe(405);
    expect((await handler(post("unexpected"))).status).toBe(400);
    const preflight = await handler(new Request("https://example.test", { method: "OPTIONS" }));
    expect(preflight.status).toBe(204);
    expect(deps.resolveCaller).not.toHaveBeenCalled();
    expect(deps.claim).not.toHaveBeenCalled();
  });
});
