import { describe, expect, it } from "vitest";
import { createListingFeeCheckoutHandler } from "../../../supabase/functions/_shared/listing-fee-checkout";

const LISTING_ID = "b6000000-0000-4000-8000-000000000001";

const request = (init: RequestInit = {}) => new Request("https://supabase.test/functions/v1/listing-fee-checkout", {
  method: "POST",
  headers: { Authorization: "Bearer test-jwt", "Content-Type": "application/json", ...(init.headers as Record<string, string> ?? {}) },
  body: JSON.stringify({ listingId: LISTING_ID }),
  ...init,
});

describe("listing-fee-checkout disabled endpoint", () => {
  const handler = createListingFeeCheckoutHandler();

  it("refuses checkout explicitly without creating an order or collecting money", async () => {
    const response = await handler(request());
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.code).toBe("payment_not_configured");
    expect(body.message).toMatch(/No checkout order was created and no money was collected/);
    expect(body.message).toMatch(/signed checkout and webhook verification/);
  });

  it("requires authentication and a well-formed listing ID", async () => {
    const unauthenticated = await handler(new Request("https://supabase.test/functions/v1/listing-fee-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listingId: LISTING_ID }),
    }));
    expect(unauthenticated.status).toBe(401);

    const invalid = await handler(request({ body: JSON.stringify({ listingId: "not-a-uuid" }) }));
    expect(invalid.status).toBe(400);
  });
});
