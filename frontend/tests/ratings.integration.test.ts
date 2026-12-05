// @vitest-environment node
/**
 * Ratings through the real frontend services, against the local
 * Supabase-compatible server (real migrations, row-level security and the
 * functions of migration 20261203105000_ratings.sql).
 *
 *   cd frontend && npm test
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedTestIdentities, type TestIdentity } from "../../tools/local-supabase/src/seed.ts";
import { startLocalSupabase, type LocalSupabase } from "../../tools/local-supabase/src/server.ts";
import { createServices } from "../src/services";
import type { Services } from "../src/services/context";
import type { ListingDraftInput } from "../src/services/listings";

let local: LocalSupabase;
let identities: TestIdentity[];

const newClient = (): SupabaseClient =>
  createClient(local.url, local.keys.publishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const signIn = async (label: string): Promise<SupabaseClient> => {
  const identity = identities.find((item) => item.label === label)!;
  const client = newClient();
  const { error } = await client.auth.signInWithPassword({
    email: identity.email,
    password: identity.password,
  });
  if (error) throw new Error(`${label}: ${error.message}`);
  return client;
};

let guest: Services;
let sellerA: Services;
let userB: Services;
let sellerC: Services;
let admin: Services;

const base: ListingDraftInput = {
  listingType: "sell",
  title: "Desk lamp",
  description: "Bright desk lamp with a spare bulb, works perfectly.",
  categoryId: 0,
  location: "Malabe",
  condition: "Good",
  price: 2500,
  guaranteeOptions: [],
};

/** Creates a listing for Seller A and publishes it. */
const publish = async (overrides: Partial<ListingDraftInput>) => {
  const created = await sellerA.listings.createDraftListing({ ...base, ...overrides });
  if (created.error) throw new Error(created.error.message);
  const id = created.data!.id;
  await sellerA.listings.submitListingForReview(id);
  const approved = await admin.moderation.approveListing(id);
  if (approved.error) throw new Error(approved.error.message);
  return id;
};

/** A request from User B that both participants have completed. */
const complete = async (listing: string) => {
  const sent = await userB.requests.submitRequest(listing, { message: "Is it still available?" });
  if (sent.error) throw new Error(sent.error.message);
  const id = sent.data!.id;
  expect((await sellerA.requests.respondToRequest(id, "accepted")).error).toBeNull();
  expect((await sellerA.requests.confirmHandover(id)).error).toBeNull();
  expect((await userB.requests.confirmHandover(id)).data!.status).toBe("completed");
  return id;
};

beforeAll(async () => {
  local = await startLocalSupabase({ port: 0 });
  identities = await seedTestIdentities(local);

  guest = createServices(newClient());
  sellerA = createServices(await signIn("Seller A"));
  userB = createServices(await signIn("User B"));
  sellerC = createServices(await signIn("Seller B"));
  admin = createServices(await signIn("Admin"));

  const categories = await guest.marketplace.fetchCategories();
  base.categoryId = categories.data!.find((category) => category.slug === "electronics")!.id;
});

afterAll(async () => {
  await local?.close?.();
});

describe("ratings", () => {
  it("lets each participant rate a completed request once, and shows the public summary", async () => {
    const listing = await publish({ title: "Rated desk lamp" });
    const request = await complete(listing);

    const mine = await userB.ratings.submitRating(request, 5, "  Exactly as described  ");
    expect(mine.error).toBeNull();
    expect(mine.data!.score).toBe(5);

    const again = await userB.ratings.submitRating(request, 1, "Changed my mind");
    expect(again.error?.code).toBe("duplicate");
    expect(again.error?.message).toMatch(/already rated/i);

    const theirs = await sellerA.ratings.submitRating(request, 4, "Paid on time");
    expect(theirs.error).toBeNull();

    const received = await sellerA.ratings.fetchMyRatings("received");
    expect(received.error).toBeNull();
    expect(received.data).toHaveLength(1);
    expect(received.data![0].raterName).toBe("User B");
    expect(received.data![0].score).toBe(5);
    expect(received.data![0].comment).toBe("Exactly as described");

    const given = await sellerA.ratings.fetchMyRatings("given");
    expect(given.data![0].rateeName).toBe("User B");
    expect(given.data![0].score).toBe(4);

    // The public summary is an average with a count, and holds no names.
    // The sold listing itself is now "transferred" (migration
    // 20261203111000_completed_item_availability.sql) and the summary only
    // answers for published listings, so it is read through another
    // published listing of the same seller; it is the seller's average.
    const transferredSummary = await guest.ratings.fetchListingRating(listing);
    expect(transferredSummary.error).toBeNull();
    expect(transferredSummary.data).toBeNull();

    const anchor = await publish({ title: "Summary anchor lamp" });
    const summary = await guest.ratings.fetchListingRating(anchor);
    expect(summary.error).toBeNull();
    expect(summary.data).toEqual({ sellerId: expect.any(String), averageScore: 5, ratingCount: 1 });
    expect(JSON.stringify(summary.data)).not.toMatch(/User B|Seller A/);

    // A student who was not part of the exchange sees no rating row.
    expect((await sellerC.ratings.fetchMyRatings("all")).data).toHaveLength(0);
  });

  it("refuses a rating before the request is completed, and from anyone else", async () => {
    const listing = await publish({ title: "Unfinished desk lamp" });
    const sent = await userB.requests.submitRequest(listing);
    expect(sent.error).toBeNull();
    expect((await sellerA.requests.respondToRequest(sent.data!.id, "accepted")).error).toBeNull();

    const early = await userB.ratings.submitRating(sent.data!.id, 5);
    expect(early.error?.code).toBe("invalid");
    expect(early.error?.message).toMatch(/completed request/i);

    const outsider = await sellerC.ratings.submitRating(sent.data!.id, 1);
    expect(outsider.error?.code).toBe("permission_denied");

    const guestRating = await guest.ratings.submitRating(sent.data!.id, 5);
    expect(guestRating.error?.code).toBe("permission_denied");

    const invalid = await userB.ratings.submitRating(sent.data!.id, 6);
    expect(invalid.error?.code).toBe("validation");
  });
});
