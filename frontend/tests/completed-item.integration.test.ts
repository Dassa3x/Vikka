// @vitest-environment node
/**
 * Completed-item availability through the real frontend services, against
 * the local Supabase-compatible server (real migrations, row-level
 * security and the functions of migration
 * 20261203111000_completed_item_availability.sql).
 *
 * Regression run for "completed items can be transacted again" (P2): after
 * a Sell, Exchange or Donate is completed the listing must stop being
 * offered and must not be transactable again, a pending request must not
 * bypass that, the owner must not be able to republish or edit the item,
 * while a returned rental stays reusable and a cancelled transaction keeps
 * the item available.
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
  const submitted = await sellerA.listings.submitListingForReview(id);
  if (submitted.error) throw new Error(submitted.error.message);
  const approved = await admin.moderation.approveListing(id);
  if (approved.error) throw new Error(approved.error.message);
  return id;
};

const colomboDate = (daysFromToday: number): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + daysFromToday * 86_400_000),
  );

/** User B requests a listing, the owner accepts and both confirm. */
const completeTransaction = async (
  listing: string,
  dates?: { startDate: string; endDate: string },
) => {
  const sent = await userB.requests.submitRequest(listing, dates ? { ...dates } : { message: "Is it still available?" });
  if (sent.error) throw new Error(sent.error.message);
  const id = sent.data!.id;
  expect((await sellerA.requests.respondToRequest(id, "accepted")).error).toBeNull();
  expect((await sellerA.requests.confirmHandover(id)).error).toBeNull();
  expect((await userB.requests.confirmHandover(id)).data!.status).toBe("completed");
  return id;
};

const ownStatus = async (listing: string): Promise<string | undefined> => {
  const own = await sellerA.listings.fetchOwnListings();
  if (own.error) throw new Error(own.error.message);
  return own.data!.listings.find((row) => row.id === listing)?.status;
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

describe("completed items", () => {
  it("marks a completed sale as transferred and removes it from the marketplace", async () => {
    const listing = await publish({ title: "Sold camera" });
    await completeTransaction(listing);

    // The owner still sees the listing, now terminal.
    expect(await ownStatus(listing)).toBe("transferred");

    // The request list shows the item as transferred.
    const sent = await userB.requests.fetchSentRequests();
    expect(sent.error).toBeNull();
    expect(sent.data!.find((row) => row.listingId === listing)?.listingStatus).toBe("transferred");

    // The public pages no longer offer it.
    const detail = await guest.marketplace.fetchListingById(listing);
    expect(detail.error?.code).toBe("not_found");

    const browse = await guest.marketplace.fetchApprovedListings({ pageSize: 60 });
    expect(browse.error).toBeNull();
    expect(browse.data!.listings.some((row) => row.id === listing)).toBe(false);
  });

  it("refuses a new request and a stale pending request on a transferred item", async () => {
    const listing = await publish({ title: "Sold tripod" });

    // User C asks while the item is still published; the request stays pending.
    const cSent = await sellerC.requests.submitRequest(listing, { message: "I can collect today." });
    expect(cSent.error).toBeNull();

    // User B's request is accepted and completed.
    const bSent = await userB.requests.submitRequest(listing);
    expect(bSent.error).toBeNull();
    expect((await sellerA.requests.respondToRequest(bSent.data!.id, "accepted")).error).toBeNull();
    expect((await sellerA.requests.confirmHandover(bSent.data!.id)).error).toBeNull();
    expect((await userB.requests.confirmHandover(bSent.data!.id)).data!.status).toBe("completed");

    // The pending request of User C can no longer be accepted...
    const accept = await sellerA.requests.respondToRequest(cSent.data!.id, "accepted");
    expect(accept.error).toBeTruthy();
    expect(accept.error?.message).toMatch(/transferred/i);

    // ...and it was not rewritten: it is still pending.
    const received = await sellerA.requests.fetchReceivedRequests();
    expect(received.error).toBeNull();
    expect(received.data!.find((row) => row.id === cSent.data!.id)?.status).toBe("pending");

    // A new request on the transferred item is refused with the reason.
    const again = await userB.requests.submitRequest(listing);
    expect(again.error).toBeTruthy();
    expect(again.error?.message).toMatch(/transferred/i);
  });

  it("stops the owner from republishing, editing or deleting a transferred listing", async () => {
    const listing = await publish({ title: "Sold hub" });
    await completeTransaction(listing);

    const reactivate = await sellerA.listings.setListingStatus(listing, "pending");
    expect(reactivate.error).toBeTruthy();
    expect(reactivate.error?.message).toMatch(/transferred/i);

    const edit = await sellerA.listings.updateOwnListing(listing, { ...base, title: "A different title" });
    expect(edit.error).toBeTruthy();

    const del = await sellerA.listings.deleteListing(listing);
    expect(del.error).toBeTruthy();

    // The row and its history are untouched.
    expect(await ownStatus(listing)).toBe("transferred");
    const received = await sellerA.requests.fetchReceivedRequests();
    expect(received.error).toBeNull();
    expect(received.data!.some((row) => row.listingId === listing)).toBe(true);
  });

  it("keeps a returned rental published and reusable", async () => {
    const listing = await publish({
      title: "Rental projector",
      listingType: "rent",
      price: 900,
      pricePeriod: "day",
    });

    const sent = await userB.requests.submitRequest(listing, {
      startDate: colomboDate(10),
      endDate: colomboDate(12),
    });
    expect(sent.error).toBeNull();
    const id = sent.data!.id;
    expect((await sellerA.requests.respondToRequest(id, "accepted")).error).toBeNull();
    expect((await sellerA.requests.confirmHandover(id)).error).toBeNull();
    expect((await userB.requests.confirmHandover(id)).data!.status).toBe("handed_over");
    // The customer reports the return first; the owner is refused until then
    // and confirms receipt only after checking the item.
    expect((await sellerA.requests.confirmReturn(id)).error?.code).toBe("invalid");
    expect((await userB.requests.confirmReturn(id)).data!.status).toBe("handed_over");
    expect((await sellerA.requests.confirmReturn(id)).data!.status).toBe("completed");

    // The item is back on the marketplace.
    expect(await ownStatus(listing)).toBe("approved");

    // Another student can rent it on free dates.
    const cSent = await sellerC.requests.submitRequest(listing, {
      startDate: colomboDate(20),
      endDate: colomboDate(21),
    });
    expect(cSent.error).toBeNull();
  });

  it("keeps the item available after a cancelled sale", async () => {
    const listing = await publish({ title: "Cancelled calculator" });

    const sent = await userB.requests.submitRequest(listing);
    expect(sent.error).toBeNull();
    expect((await sellerA.requests.respondToRequest(sent.data!.id, "accepted")).error).toBeNull();
    const cancelled = await userB.requests.cancelRequest(sent.data!.id, "Found another one");
    expect(cancelled.error).toBeNull();
    expect(cancelled.data!.status).toBe("cancelled");

    expect(await ownStatus(listing)).toBe("approved");

    const cSent = await sellerC.requests.submitRequest(listing);
    expect(cSent.error).toBeNull();
  });
});