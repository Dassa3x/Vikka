// @vitest-environment node
/**
 * Request lifecycle through the real frontend services, against the local
 * Supabase-compatible server (real migrations, row-level security and the
 * request functions of migration 20261203102000_request_lifecycle.sql).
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

const identity = (label: string) => identities.find((item) => item.label === label)!;

const colomboDate = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

let guest: Services;
let sellerA: Services;
let userB: Services;
let sellerC: Services;
let admin: Services;
let categoryId: number;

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

beforeAll(async () => {
  local = await startLocalSupabase({ port: 0 });
  identities = await seedTestIdentities(local);

  guest = createServices(newClient());
  sellerA = createServices(await signIn("Seller A"));
  userB = createServices(await signIn("User B"));
  sellerC = createServices(await signIn("Seller B"));
  admin = createServices(await signIn("Admin"));

  const categories = await guest.marketplace.fetchCategories();
  categoryId = categories.data!.find((category) => category.slug === "electronics")!.id;
  base.categoryId = categoryId;
});

afterAll(async () => {
  await local?.close?.();
});

describe("request lifecycle", () => {
  it("shares contact details from the moment the request is sent, and only with the two participants", async () => {
    const listing = await publish({ title: "Contact test lamp" });

    const sent = await userB.requests.submitRequest(listing, { message: "Is it still available?" });
    expect(sent.error).toBeNull();
    const id = sent.data!.id;

    // Contact details are shared from submission, while the request is pending.
    const pendingOwnerSees = await sellerA.requests.fetchContactDetails(id);
    expect(pendingOwnerSees.error).toBeNull();
    expect(pendingOwnerSees.data).toMatchObject({
      available: true,
      participant: "requester",
      fullName: identity("User B").label,
      email: identity("User B").email,
      phoneNumber: null,
      phoneVerified: false,
      pickupLocation: null,
    });
    expect((await userB.requests.fetchContactDetails(id)).error).toBeNull();
    expect((await sellerC.requests.fetchContactDetails(id)).error?.code).toBe("permission_denied");

    // The name in the request list stays hidden until acceptance.
    const pending = (await sellerA.requests.fetchReceivedRequests()).data!.find((row) => row.id === id)!;
    expect(pending.requesterName).toBeNull();
    expect(pending.listingTitle).toBe("Contact test lamp");

    const accepted = await sellerA.requests.respondToRequest(id, "accepted", "See you at the gate.");
    expect(accepted.error).toBeNull();
    expect(accepted.data!.status).toBe("accepted");
    expect(accepted.data!.agreedPrice).toBe(2500);
    expect(accepted.data!.overlapProtected).toBe(true);

    const ownerSees = await sellerA.requests.fetchContactDetails(id);
    expect(ownerSees.error).toBeNull();
    expect(ownerSees.data).toEqual({
      available: true,
      participant: "requester",
      fullName: identity("User B").label,
      email: identity("User B").email,
      phoneNumber: null,
      phoneVerified: false,
      pickupLocation: null,
    });

    const requesterSees = await userB.requests.fetchContactDetails(id);
    expect(requesterSees.data).toEqual({
      available: true,
      participant: "owner",
      fullName: identity("Seller A").label,
      email: identity("Seller A").email,
      phoneNumber: null,
      phoneVerified: false,
      pickupLocation: null,
    });

    expect((await sellerC.requests.fetchContactDetails(id)).error?.code).toBe("permission_denied");

    const received = (await sellerA.requests.fetchReceivedRequests()).data!.find((row) => row.id === id)!;
    expect(received.requesterName).toBe(identity("User B").label);
    expect(received.agreedPrice).toBe(2500);
    expect(received.decisionNote).toBe("See you at the gate.");
    const sentRow = (await userB.requests.fetchSentRequests()).data!.find((row) => row.id === id)!;
    expect(sentRow.ownerName).toBe(identity("Seller A").label);
    expect((await sellerC.requests.fetchSentRequests()).data).toEqual([]);
    expect((await sellerC.requests.fetchReceivedRequests()).data).toEqual([]);

    // Once the request is cancelled, contact details stop being shared and
    // the participant names go back to being hidden.
    const cancelled = await userB.requests.cancelRequest(id, "Found another one");
    expect(cancelled.error).toBeNull();
    const refused = await userB.requests.fetchContactDetails(id);
    expect(refused.error?.code).toBe("invalid");
    expect(refused.error?.message).toMatch(/no longer shared/i);
    expect((await sellerA.requests.fetchReceivedRequests()).data!.find((row) => row.id === id)!.requesterName).toBeNull();
    expect((await userB.requests.fetchSentRequests()).data!.find((row) => row.id === id)!.ownerName).toBeNull();
  });

  it("completes a sale when both participants confirm the handover", async () => {
    const listing = await publish({ title: "Handover test lamp" });
    const id = (await userB.requests.submitRequest(listing)).data!.id;
    await sellerA.requests.respondToRequest(id, "accepted");

    const first = await userB.requests.confirmHandover(id);
    expect(first.data!.status).toBe("accepted");

    const second = await sellerA.requests.confirmHandover(id);
    expect(second.data!.status).toBe("completed");

    // A repeated click is not an error, and a sale has no return.
    expect((await sellerA.requests.confirmHandover(id)).data!.status).toBe("completed");
    expect((await userB.requests.confirmReturn(id)).error?.code).toBe("invalid");

    const row = (await userB.requests.fetchSentRequests()).data!.find((item) => item.id === id)!;
    expect(row.status).toBe("completed");
    expect(row.completedAt).not.toBeNull();
    expect(row.ownerHandoverConfirmedAt).not.toBeNull();
    expect(row.requesterHandoverConfirmedAt).not.toBeNull();
  });

  it("protects booked rental dates from overlapping requests and completes the rental", async () => {
    const listing = await publish({ title: "Rental test tripod", listingType: "rent", price: 350 });
    const start = colomboDate(2);
    const end = colomboDate(4);

    const b = await userB.requests.submitRequest(listing, { startDate: start, endDate: end });
    const c = await sellerC.requests.submitRequest(listing, { startDate: colomboDate(3), endDate: colomboDate(5) });
    expect(b.error).toBeNull();
    expect(c.error).toBeNull();

    // Two pending requests may overlap; nothing is booked yet.
    expect((await guest.requests.fetchBookedRanges(listing)).data).toEqual([]);

    const acceptedB = await sellerA.requests.respondToRequest(b.data!.id, "accepted");
    expect(acceptedB.data!.rentalDays).toBe(2);
    expect(acceptedB.data!.agreedPrice).toBe(700);

    expect((await guest.requests.fetchBookedRanges(listing)).data).toEqual([{ startDate: start, endDate: end }]);

    // Accepting the overlapping request is refused and leaves it pending.
    const acceptedC = await sellerA.requests.respondToRequest(c.data!.id, "accepted");
    expect(acceptedC.error?.code).toBe("invalid");
    expect(acceptedC.error?.message).toMatch(/already booked/i);
    const cRow = (await sellerC.requests.fetchSentRequests()).data!.find((row) => row.id === c.data!.id)!;
    expect(cRow.status).toBe("pending");

    // A new request for booked dates is refused as well.
    const fresh = await createServices(await signIn("Admin"));
    const clash = await fresh.requests.submitRequest(listing, { startDate: colomboDate(3), endDate: colomboDate(5) });
    expect(clash.error?.code).toBe("invalid");
    expect(clash.error?.message).toMatch(/already booked/i);

    // Handover, then return: both participants confirm each step.
    expect((await userB.requests.confirmHandover(b.data!.id)).data!.status).toBe("accepted");
    expect((await sellerA.requests.confirmHandover(b.data!.id)).data!.status).toBe("handed_over");
    expect((await userB.requests.cancelRequest(b.data!.id)).error?.code).toBe("invalid");
    expect((await userB.requests.confirmReturn(b.data!.id)).data!.status).toBe("handed_over");
    expect((await sellerA.requests.confirmReturn(b.data!.id)).data!.status).toBe("completed");

    // A completed rental no longer blocks the dates.
    expect((await guest.requests.fetchBookedRanges(listing)).data).toEqual([]);
  });

  it("lets either participant cancel an accepted request before the handover", async () => {
    const listing = await publish({ title: "Cancellation test tripod", listingType: "rent", price: 500 });
    const start = colomboDate(8);
    const end = colomboDate(10);

    const sent = await userB.requests.submitRequest(listing, { startDate: start, endDate: end });
    await sellerA.requests.respondToRequest(sent.data!.id, "accepted");
    expect((await guest.requests.fetchBookedRanges(listing)).data).toHaveLength(1);

    const cancelled = await sellerA.requests.cancelRequest(sent.data!.id, "The item needs a repair");
    expect(cancelled.error).toBeNull();
    expect(cancelled.data!.status).toBe("cancelled");
    expect(cancelled.data!.cancellationPolicy).toBe("24h_from_acceptance_before_handover");

    const row = (await userB.requests.fetchSentRequests()).data!.find((item) => item.id === sent.data!.id)!;
    expect(row.status).toBe("cancelled");
    expect(row.cancelledBy).toBe(identity("Seller A").id);
    expect(row.cancellationReason).toBe("The item needs a repair");
    expect(row.agreedPrice).toBe(1000);

    // The dates are free again and the requester may ask once more.
    expect((await guest.requests.fetchBookedRanges(listing)).data).toEqual([]);
    const again = await userB.requests.submitRequest(listing, { startDate: start, endDate: end });
    expect(again.error).toBeNull();
    expect(again.data!.status).toBe("pending");
  });

  it("refuses acceptance when the listing terms changed after the request was sent", async () => {
    const listing = await publish({ title: "Terms test lamp", price: 3000 });
    const sent = await userB.requests.submitRequest(listing);

    const edited = await sellerA.listings.updateOwnListing(listing, { ...base, title: "Terms test lamp", price: 2800 });
    expect(edited.error).toBeNull();
    expect(edited.data!.status).toBe("pending");
    expect((await admin.moderation.approveListing(listing)).error).toBeNull();

    const accepted = await sellerA.requests.respondToRequest(sent.data!.id, "accepted");
    expect(accepted.error?.code).toBe("invalid");
    expect(accepted.error?.message).toMatch(/terms changed/i);
  });

  it("refuses acceptance on a listing that is no longer published", async () => {
    const listing = await publish({ title: "Deactivation test lamp" });
    const sent = await userB.requests.submitRequest(listing);

    expect((await sellerA.listings.setListingStatus(listing, "deactivated")).error).toBeNull();

    const accepted = await sellerA.requests.respondToRequest(sent.data!.id, "accepted");
    expect(accepted.error?.code).toBe("invalid");
    expect(accepted.error?.message).toMatch(/not published/i);

    // The requester can still withdraw the request.
    expect((await userB.requests.cancelRequest(sent.data!.id)).data!.status).toBe("cancelled");
  });
});
