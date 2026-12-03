// @vitest-environment node
/**
 * Day 1 end-to-end check of the real frontend services against the local
 * Supabase-compatible server (real migrations, RLS, Storage policies and the
 * listing-photo-urls Edge Function).
 *
 *   cd frontend && npm test
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePng } from "../../tools/local-supabase/src/png.ts";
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

const idOf = (label: string) => identities.find((item) => item.label === label)!.id;

const pngFile = (name: string, rgb: [number, number, number]) =>
  new File([makePng(48, 48, rgb)], name, { type: "image/png" });

const colomboDate = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

let guest: Services;
let sellerA: Services;
let userB: Services;
let sellerC: Services;
let admin: Services;
let sellerAClient: SupabaseClient;
let adminClient: SupabaseClient;
let categoryId: number;
let listingA: string;
let listingC: string;

const sellDraft: ListingDraftInput = {
  listingType: "sell",
  title: "Scientific calculator FX-991EX",
  description: "Used for one semester, works perfectly, cover included.",
  categoryId: 0,
  location: "Malabe",
  condition: "Good",
  price: 4500,
  guaranteeOptions: ["Return in same condition"],
};

beforeAll(async () => {
  local = await startLocalSupabase({ port: 0 });
  identities = await seedTestIdentities(local);

  guest = createServices(newClient());
  sellerAClient = await signIn("Seller A");
  sellerA = createServices(sellerAClient);
  userB = createServices(await signIn("User B"));
  sellerC = createServices(await signIn("Seller B"));
  adminClient = await signIn("Admin");
  admin = createServices(adminClient);

  const categories = await guest.marketplace.fetchCategories();
  categoryId = categories.data!.find((category) => category.slug === "electronics")!.id;
  sellDraft.categoryId = categoryId;
});

afterAll(async () => {
  await local?.close();
});

describe("Day 1: seller saves an item with photos, admin approves, guest sees it", () => {
  it("guest sees the nine campus categories and no listings", async () => {
    const result = await guest.marketplace.fetchApprovedListings();

    expect(result.error).toBeNull();
    expect(result.data!.categories).toHaveLength(9);
    expect(result.data!.listings).toHaveLength(0);
  });

  it("seller A saves a listing with two photos and submits it", async () => {
    const created = await sellerA.listings.createDraftListing(sellDraft);
    expect(created.error).toBeNull();
    listingA = created.data!.id;

    const uploaded = await sellerA.listings.uploadListingPhotos(listingA, [
      pngFile("front.png", [23, 107, 91]),
      pngFile("back.png", [104, 88, 166]),
    ]);
    expect(uploaded.error).toBeNull();
    expect(uploaded.data).toHaveLength(2);

    const submitted = await sellerA.listings.submitListingForReview(listingA);
    expect(submitted.error).toBeNull();
    expect(submitted.data!.status).toBe("pending");
  });

  it("seller A still sees the pending listing and its photos after a reload", async () => {
    const own = await sellerA.listings.fetchOwnListings();
    expect(own.error).toBeNull();

    const listing = own.data!.listings.find((row) => row.id === listingA)!;
    expect(listing.status).toBe("pending");
    expect(own.data!.images.filter((image) => image.listing_id === listingA)).toHaveLength(2);

    const photos = await sellerA.listings.fetchOwnListingPhotos([listingA]);
    expect(photos.error).toBeNull();
    expect(photos.data![listingA]).toHaveLength(2);
  });

  it("rejects a fourth photo, an oversized photo, a wrong format and a renamed file", async () => {
    const created = await sellerA.listings.createDraftListing({
      ...sellDraft,
      title: "Photo rules test",
    });
    const listingId = created.data!.id;

    const third = await sellerA.listings.uploadListingPhotos(listingId, [
      pngFile("1.png", [1, 2, 3]),
      pngFile("2.png", [4, 5, 6]),
      pngFile("3.png", [7, 8, 9]),
    ]);
    expect(third.error).toBeNull();

    const fourth = await sellerA.listings.uploadListingPhotos(listingId, [pngFile("4.png", [10, 11, 12])]);
    expect(fourth.error?.code).toBe("invalid_photo");
    expect(fourth.error?.message).toMatch(/at most 3 photos/i);

    // Each of these gets its own empty listing so the count rule is not the
    // reason for the refusal.
    const emptyListing = async (title: string) =>
      (await sellerA.listings.createDraftListing({ ...sellDraft, title })).data!.id;

    const oversize = await sellerA.listings.uploadListingPhotos(await emptyListing("Oversize"), [
      new File([new Uint8Array(9 * 1024 * 1024)], "huge.png", { type: "image/png" }),
    ]);
    expect(oversize.error?.code).toBe("invalid_photo");
    expect(oversize.error?.message).toMatch(/8 MB/);

    const wrongType = await sellerA.listings.uploadListingPhotos(await emptyListing("Wrong type"), [
      new File([new TextEncoder().encode("notes")], "notes.txt", { type: "text/plain" }),
    ]);
    expect(wrongType.error?.code).toBe("invalid_photo");
    expect(wrongType.error?.message).toMatch(/JPG and PNG/);

    const renamed = await sellerA.listings.uploadListingPhotos(await emptyListing("Renamed"), [
      new File([new TextEncoder().encode("not an image at all")], "fake.png", { type: "image/png" }),
    ]);
    expect(renamed.error?.code).toBe("invalid_photo");
    expect(renamed.error?.message).toMatch(/not a real JPG or PNG/i);

    // The bucket itself enforces the same limits, independently of the client.
    const path = `${idOf("Seller A")}/${listingId}`;
    const storageOversize = await sellerAClient.storage
      .from("listing-review")
      .upload(`${path}/huge.png`, new File([new Uint8Array(9 * 1024 * 1024)], "huge.png", { type: "image/png" }), {
        contentType: "image/png",
      });
    expect(storageOversize.error).not.toBeNull();

    const storageWrongType = await sellerAClient.storage
      .from("listing-review")
      .upload(`${path}/notes.txt`, new File([new TextEncoder().encode("notes")], "notes.txt", { type: "text/plain" }), {
        contentType: "text/plain",
      });
    expect(storageWrongType.error).not.toBeNull();

    const own = await sellerA.listings.fetchOwnListings();
    const images = own.data!.images.filter((image) => image.listing_id === listingId);
    expect(images).toHaveLength(3);
  });

  it("guest and user B cannot see the pending listing, its photos or edit it", async () => {
    const browse = await userB.marketplace.fetchApprovedListings();
    expect(browse.data!.listings).toHaveLength(0);

    const detail = await userB.marketplace.fetchListingById(listingA);
    expect(detail.error?.code).toBe("not_found");

    const photos = await userB.listings.fetchOwnListingPhotos([listingA]);
    expect(photos.data).toEqual({});

    const guestPhotos = await guest.listings.fetchOwnListingPhotos([listingA]);
    expect(guestPhotos.error?.code).toBe("not_authenticated");

    const edit = await userB.listings.updateDraftListing(listingA, { ...sellDraft, title: "Hijacked" });
    expect(edit.error).not.toBeNull();

    const upload = await userB.listings.uploadListingPhotos(listingA, [pngFile("hack.png", [0, 0, 0])]);
    expect(upload.error).not.toBeNull();
  });

  it("normal users cannot open the queue or approve, reject or raise their role", async () => {
    const queue = await userB.moderation.fetchPendingListings();
    expect(queue.error?.code).toBe("permission_denied");

    const approve = await userB.moderation.approveListing(listingA);
    expect(approve.error?.code).toBe("permission_denied");

    const reject = await userB.moderation.rejectListing(listingA, "because");
    expect(reject.error?.code).toBe("permission_denied");

    const role = await userB.profile.fetchMyRole();
    expect(role.data).toBe("buyer");

    const escalate = await (await signIn("User B"))
      .from("user_roles")
      .update({ role: "admin" })
      .eq("user_id", idOf("User B"));
    expect(escalate.error).not.toBeNull();
  });

  it("admin approves; a new guest session sees the listing and can load the photos", async () => {
    const queue = await admin.moderation.fetchPendingListings();
    expect(queue.error).toBeNull();
    expect(queue.data!.map((item) => item.id)).toContain(listingA);
    expect(queue.data!.find((item) => item.id === listingA)!.photos).toHaveLength(2);

    const approved = await admin.moderation.approveListing(listingA);
    expect(approved.error).toBeNull();

    const freshGuest = createServices(newClient());
    const browse = await freshGuest.marketplace.fetchApprovedListings();
    expect(browse.error).toBeNull();
    expect(browse.data!.listings.map((item) => item.id)).toEqual([listingA]);

    const detail = await freshGuest.marketplace.fetchListingById(listingA);
    expect(detail.error).toBeNull();
    expect(detail.data!.title).toBe(sellDraft.title);
    expect(detail.data!.categoryName).toBe("Electronics & Accessories");
    expect(detail.data!.photos).toHaveLength(2);

    const response = await fetch(detail.data!.photos[0].url);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.ok).toBe(true);
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("admin rejects another listing with a reason; only the seller sees it", async () => {
    const created = await sellerC.listings.createDraftListing({
      ...sellDraft,
      title: "Desk lamp",
      listingType: "donate",
      price: 0,
    });
    listingC = created.data!.id;
    await sellerC.listings.submitListingForReview(listingC);

    const noReason = await admin.moderation.rejectListing(listingC, "   ");
    expect(noReason.error?.code).toBe("validation");

    const rejected = await admin.moderation.rejectListing(listingC, "  Add a clear photo of the lamp.  ");
    expect(rejected.error).toBeNull();

    const own = await sellerC.listings.fetchOwnListings();
    const listing = own.data!.listings.find((row) => row.id === listingC)!;
    expect(listing.status).toBe("rejected");
    expect(listing.rejection_reason).toBe("Add a clear photo of the lamp.");

    const browse = await userB.marketplace.fetchApprovedListings();
    expect(browse.data!.listings.map((item) => item.id)).not.toContain(listingC);

    const log = await admin.moderation.fetchModerationLog();
    expect(log.error).toBeNull();
    expect(log.data!.map((entry) => entry.newStatus).sort()).toEqual(["approved", "rejected"]);
    expect(log.data!.find((entry) => entry.listingId === listingC)!.actorId).toBe(idOf("Admin"));
  });

  it("admin cannot approve their own listing", async () => {
    const created = await admin.listings.createDraftListing({ ...sellDraft, title: "Admin's own item" });
    const ownListing = created.data!.id;
    await admin.listings.submitListingForReview(ownListing);

    const approve = await admin.moderation.approveListing(ownListing);
    expect(approve.error?.code).toBe("permission_denied");
    expect(approve.error?.message).toMatch(/own listing/i);

    const own = await admin.listings.fetchOwnListings();
    expect(own.data!.listings.find((row) => row.id === ownListing)!.status).toBe("pending");
  });

  it("user B requests seller A's listing; only the owner can accept", async () => {
    const sent = await userB.requests.submitRequest(listingA, { message: "Can I collect it tomorrow?" });
    expect(sent.error).toBeNull();
    expect(sent.data!.status).toBe("pending");
    expect(sent.data!.overlapProtected).toBe(false);

    const sentList = await userB.requests.fetchSentRequests();
    expect(sentList.data!.map((item) => item.id)).toContain(sent.data!.id);

    const received = await sellerA.requests.fetchReceivedRequests();
    expect(received.data!.map((item) => item.id)).toContain(sent.data!.id);

    const thirdParty = await sellerC.requests.fetchSentRequests();
    expect(thirdParty.data).toEqual([]);

    const requesterAccepts = await userB.requests.respondToRequest(sent.data!.id, "accepted");
    expect(requesterAccepts.error?.code).toBe("permission_denied");

    const accepted = await sellerA.requests.respondToRequest(sent.data!.id, "accepted", "See you at the gate.");
    expect(accepted.error).toBeNull();
    expect(accepted.data!.status).toBe("accepted");

    const again = await sellerA.requests.respondToRequest(sent.data!.id, "rejected");
    expect(again.error?.code).toBe("invalid");

    const self = await sellerA.requests.submitRequest(listingA);
    expect(self.error?.code).toBe("permission_denied");

    const unapproved = await userB.requests.submitRequest(listingC);
    expect(unapproved.error?.code).toBe("permission_denied");
  });

  it("rental requests need valid dates and can be cancelled by the requester", async () => {
    const created = await sellerA.listings.createDraftListing({
      ...sellDraft,
      title: "Tripod for rent",
      listingType: "rent",
      price: 350,
    });
    const rentListing = created.data!.id;
    await sellerA.listings.submitListingForReview(rentListing);
    expect((await admin.moderation.approveListing(rentListing)).error).toBeNull();

    const missing = await userB.requests.submitRequest(rentListing, {});
    expect(missing.error?.code).toBe("invalid");

    const backwards = await userB.requests.submitRequest(rentListing, {
      startDate: colomboDate(4),
      endDate: colomboDate(2),
    });
    expect(backwards.error?.code).toBe("invalid");

    const past = await userB.requests.submitRequest(rentListing, {
      startDate: colomboDate(-2),
      endDate: colomboDate(-1),
    });
    expect(past.error?.code).toBe("invalid");

    const tooLong = await userB.requests.submitRequest(rentListing, {
      startDate: colomboDate(1),
      endDate: colomboDate(20),
    });
    expect(tooLong.error?.code).toBe("invalid");

    const valid = await userB.requests.submitRequest(rentListing, {
      startDate: colomboDate(2),
      endDate: colomboDate(4),
    });
    expect(valid.error).toBeNull();
    expect(valid.data!.status).toBe("pending");

    const duplicate = await userB.requests.submitRequest(rentListing, {
      startDate: colomboDate(5),
      endDate: colomboDate(6),
    });
    expect(duplicate.error?.code).toBe("duplicate");

    const ownerCancels = await sellerA.requests.cancelRequest(valid.data!.id);
    expect(ownerCancels.error?.code).toBe("permission_denied");

    const cancelled = await userB.requests.cancelRequest(valid.data!.id);
    expect(cancelled.error).toBeNull();
    expect(cancelled.data!.status).toBe("cancelled");
  });

  it("registration number is stored once, normalised, and never exposed to others", async () => {
    const stored = await sellerA.profile.setRegistrationNumber("  cin/2023/0042 ");
    expect(stored.error).toBeNull();
    expect(stored.data).toBe("CIN/2023/0042");

    const again = await sellerA.profile.setRegistrationNumber("CIN/2023/9999");
    expect(again.error?.code).toBe("permission_denied");

    const profile = await sellerA.profile.fetchMyProfile();
    expect(profile.data!.registrationNo).toBe("CIN/2023/0042");
    expect(profile.data!.fullName).toBe("Seller A");

    const other = await (await signIn("User B")).from("profiles").select("id").eq("id", idOf("Seller A"));
    expect(other.data).toEqual([]);
  });
});
