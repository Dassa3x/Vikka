// @vitest-environment node
/**
 * Wishlist and notifications through the real frontend services, against the
 * local Supabase-compatible server (real migrations, row-level security and
 * the functions of migrations 20261203106000_wishlist.sql and
 * 20261203107000_notifications.sql).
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

describe("wishlist", () => {
  it("saves, lists and removes a published listing, privately", async () => {
    const listing = await publish({ title: "Wishlist desk lamp" });

    expect((await guest.wishlist.save(listing)).error?.code).toBe("permission_denied");

    expect((await userB.wishlist.save(listing)).data).toEqual({ saved: true });
    expect((await userB.wishlist.save(listing)).data).toEqual({ saved: true });

    const mine = await userB.wishlist.fetchWishlist();
    expect(mine.error).toBeNull();
    expect(mine.data!.map((item) => item.listingId)).toEqual([listing]);
    expect(mine.data![0].listingStatus).toBe("approved");

    // The owner and another student see nothing of it.
    expect((await sellerA.wishlist.fetchWishlist()).data).toHaveLength(0);
    expect((await sellerC.wishlist.fetchWishlist()).data).toHaveLength(0);

    // A listing that is no longer published stays in the list, marked.
    expect((await sellerA.listings.setListingStatus(listing, "deactivated")).error).toBeNull();
    const after = await userB.wishlist.fetchWishlist();
    expect(after.data![0].listingStatus).toBe("deactivated");

    expect((await userB.wishlist.remove(listing)).data).toEqual({ saved: false });
    expect((await userB.wishlist.remove(listing)).data).toEqual({ saved: false });
    expect((await userB.wishlist.fetchWishlist()).data).toHaveLength(0);
  });

  it("refuses a listing that is not published", async () => {
    const created = await sellerA.listings.createDraftListing({ ...base, title: "Wishlist draft" });
    expect(created.error).toBeNull();

    const result = await userB.wishlist.save(created.data!.id);
    expect(result.error?.code).toBe("invalid");
    expect(result.error?.message).toMatch(/Only published listings/i);
  });
});

describe("notifications", () => {
  it("writes a notification for every change of a request, for the right person", async () => {
    const listing = await publish({ title: "Notification desk lamp" });

    const sent = await userB.requests.submitRequest(listing, { message: "Is it still available?" });
    expect(sent.error).toBeNull();
    const id = sent.data!.id;

    // The owner is told about the request, without the requester's name.
    const ownerList = await sellerA.notifications.fetchNotifications();
    expect(ownerList.error).toBeNull();
    expect(ownerList.data).toHaveLength(1);
    expect(ownerList.data![0].kind).toBe("request_received");
    expect(ownerList.data![0].body).toContain("Notification desk lamp");
    expect(ownerList.data![0].body).not.toContain("User B");
    expect((await sellerA.notifications.fetchUnreadCount()).data).toBe(1);

    // The requester hears nothing about their own request.
    expect((await userB.notifications.fetchNotifications()).data).toHaveLength(0);

    expect((await sellerA.requests.respondToRequest(id, "accepted")).error).toBeNull();
    expect((await sellerA.requests.confirmHandover(id)).error).toBeNull();
    expect((await userB.requests.confirmHandover(id)).data!.status).toBe("completed");

    const buyerList = await userB.notifications.fetchNotifications();
    expect(buyerList.data!.map((item) => item.kind)).toEqual(["exchange_completed", "request_accepted"]);
    expect((await userB.notifications.fetchUnreadCount()).data).toBe(2);

    // The owner got the request and the completion, not their own decisions.
    expect((await sellerA.notifications.fetchNotifications()).data!.map((item) => item.kind)).toEqual([
      "exchange_completed",
      "request_received",
    ]);

    // A third student sees nothing and cannot mark anything as read.
    expect((await sellerC.notifications.fetchNotifications()).data).toHaveLength(0);
    expect((await sellerC.notifications.markRead(buyerList.data![0].id)).error?.code).toBe("not_found");

    // Reading is a database write and is idempotent.
    const read = await userB.notifications.markRead(buyerList.data![1].id);
    expect(read.error).toBeNull();
    expect(read.data!.readAt).toBeTruthy();
    expect((await userB.notifications.markRead(buyerList.data![1].id)).error).toBeNull();
    expect((await userB.notifications.fetchUnreadCount()).data).toBe(1);
    expect((await userB.notifications.fetchNotifications(true)).data).toHaveLength(1);

    expect((await sellerA.notifications.markAllRead()).data).toEqual({ updated: 2 });
    expect((await sellerA.notifications.markAllRead()).data).toEqual({ updated: 0 });
    expect((await sellerA.notifications.fetchUnreadCount()).data).toBe(0);
  });
});
