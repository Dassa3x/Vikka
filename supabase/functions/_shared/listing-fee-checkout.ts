// The owner-facing endpoint deliberately refuses checkout until a payment
// provider, signed webhook and staging account are configured. Keeping this as
// an explicit 503 is safer than creating a payment order that cannot be settled.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status,
  headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Safe disabled checkout until a real provider adapter exists. Supabase's
 * function gateway verifies JWTs for this function; no order or charge is
 * created here. The response provides the exact outstanding setup state.
 */
export function createListingFeeCheckoutHandler() {
  return async function handle(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (request.method !== "POST") return json(405, { code: "method_not_allowed", message: "Use POST." });
    if (!request.headers.get("Authorization")) {
      return json(401, { code: "not_authenticated", message: "Sign in to start a listing-fee checkout." });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json(400, { code: "invalid_request", message: "Request body must be JSON." });
    }

    const listingId = (body as { listingId?: unknown } | null)?.listingId;
    if (typeof listingId !== "string" || !UUID.test(listingId)) {
      return json(400, { code: "invalid_request", message: "A valid listing ID is required." });
    }

    return json(503, {
      code: "payment_not_configured",
      message: "Listing-fee payments are not configured yet. No checkout order was created and no money was collected. Vikka must select a provider, configure its credentials, implement signed checkout and webhook verification, and complete staging payment tests.",
    });
  };
}
