// Owner-facing listing-fee checkout is intentionally disabled until a real
// payment provider and its signed webhook have been integrated and tested.
import { createListingFeeCheckoutHandler } from "../_shared/listing-fee-checkout.ts";

Deno.serve(createListingFeeCheckoutHandler());
