// @vitest-environment node
/**
 * Listing reports and overdue rentals through the real frontend services,
 * against the local Supabase-compatible server (real migrations, row-level
 * security and the functions of migrations 20261203103000_listing_reports.sql
 * and 20261203104000_overdue_rentals.sql).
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

const colomboDate = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

let guest: Services;
let sellerA: Services;
let userB: Services;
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
  admin = createServices(await signIn("Admin"));

  const categories = await guest.marketplace.fetchCategories();
  base.categoryId = categories.data!.find((category) => category.slug === "electronics")!.id;
});

afterAll(async () => {
  await local?.close?.();
});

describe("listing reports", () => {
  it("stores a report, refuses a second open one, and closes it with an admin decision", async () => {
    const listing = await publish({ title: "Reported desk lamp" });

    const sent = await userB.reports.submitReport(listing, "misleading", "  The photo is not the item  ");
    expect(sent.error).toBeNull();
    expect(sent.data!.status).toBe("open");

    const again = await userB.reports.submitReport(listing, "other", "Again");
    expect(again.error?.code).toBe("duplicate");
    expect(again.error?.message).toMatch(/already have an open report/i);

    // The seller cannot see the report, and a student cannot open the queue.
    expect((await sellerA.reports.fetchReports("open")).error?.code).toBe("permission_denied");
    expect((await userB.reports.fetchReports("open")).error?.code).toBe("permission_denied");

    const queue = await admin.reports.fetchReports("open");
    expect(queue.error).toBeNull();
    const row = queue.data!.find((report) => report.id === sent.data!.id)!;
    expect(row.listingTitle).toBe("Reported desk lamp");
    expect(row.reporterName).toBe("User B");
    expect(row.details).toBe("The photo is not the item");
    expect(row.status).toBe("open");

    const resolved = await admin.reports.resolveReport(row.id, "resolved", "Listing corrected");
    expect(resolved.data!.status).toBe("resolved");

    // The decision is final and the report has left the open queue.
    expect((await admin.reports.resolveReport(row.id, "dismissed")).error?.code).toBe("invalid");
    expect((await admin.reports.fetchReports("open")).data!.some((report) => report.id === row.id)).toBe(false);
    expect((await admin.reports.fetchReports("resolved")).data!.some((report) => report.id === row.id)).toBe(true);
  });

  it("refuses a guest, an unknown reason, and a report on the reporter's own listing", async () => {
    const listing = await publish({ title: "Own listing lamp" });

    expect((await guest.reports.submitReport(listing, "other")).error?.code).toBe("permission_denied");
    expect((await userB.reports.submitReport(listing, "because" as "other")).error?.code).toBe("validation");
    expect((await sellerA.reports.submitReport(listing, "other")).error?.code).toBe("permission_denied");
  });

  it("refuses a report on a listing that is not published", async () => {
    const created = await sellerA.listings.createDraftListing({ ...base, title: "Draft lamp" });
    expect(created.error).toBeNull();

    const result = await userB.reports.submitReport(created.data!.id, "other");
    expect(result.error?.code).toBe("invalid");
    expect(result.error?.message).toMatch(/Only published listings/i);
  });
});

describe("overdue rentals", () => {
  it("marks nothing as overdue while the return day has not passed", async () => {
    const listing = await publish({ title: "Overdue test camera", listingType: "rent", price: 500, pricePeriod: "day" });

    const sent = await userB.requests.submitRequest(listing, {
      startDate: colomboDate(1),
      endDate: colomboDate(3),
    });
    expect(sent.error).toBeNull();
    expect((await sellerA.requests.respondToRequest(sent.data!.id, "accepted")).error).toBeNull();
    expect((await sellerA.requests.confirmHandover(sent.data!.id)).error).toBeNull();
    expect((await userB.requests.confirmHandover(sent.data!.id)).data!.status).toBe("handed_over");

    const received = await sellerA.requests.fetchReceivedRequests();
    const row = received.data!.find((request) => request.id === sent.data!.id)!;
    expect(row.status).toBe("handed_over");
    expect(row.isOverdue).toBe(false);
    expect(row.daysOverdue).toBeNull();

    const all = await userB.requests.fetchAllRequests();
    expect(all.error).toBeNull();
    expect(all.data!.find((request) => request.id === sent.data!.id)!.isOverdue).toBe(false);
  });
});
