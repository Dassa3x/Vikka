import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MAX_REPORT_DELETION_REASON, MAX_REPORT_DETAILS, createReportsService } from "./reports";

type RpcResult = { data: unknown; error: unknown };

function makeClient(rpc: (name: string, args: Record<string, unknown>) => RpcResult | Promise<RpcResult>) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return rpc(name, args);
    }),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const dbError = (code: string, message: string) => ({ code, message, details: null, hint: null });

describe("reports service", () => {
  it("refuses to send without a reason", async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const result = await createReportsService(client).submitReport("listing-1", "", "Something");
    expect(result.error?.code).toBe("validation");
    expect(calls).toHaveLength(0);
  });

  it("refuses a description longer than the limit before calling the server", async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const result = await createReportsService(client).submitReport(
      "listing-1",
      "misleading",
      "x".repeat(MAX_REPORT_DETAILS + 1),
    );
    expect(result.error?.message).toMatch(/1000 characters or fewer/);
    expect(calls).toHaveLength(0);
  });

  it("submits an account report with an allowed reason and trimmed details", async () => {
    const { client, calls } = makeClient(() => ({ data: { id: "account-report-1", status: "open" }, error: null }));
    const service = createReportsService(client);
    const result = await service.submitAccountReport("user-2", "impersonation", "  Pretends to collect login details.  ");
    expect(result.data).toEqual({ id: "account-report-1", status: "open" });
    expect(calls[0]).toEqual({
      name: "submit_account_report",
      args: { p_target_user_id: "user-2", p_reason: "impersonation", p_details: "Pretends to collect login details." },
    });
  });

  it("validates account report reason and details before calling the server", async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const service = createReportsService(client);
    expect((await service.submitAccountReport("user-2", "")).error?.code).toBe("validation");
    expect((await service.submitAccountReport("user-2", "other", "x".repeat(MAX_REPORT_DETAILS + 1))).error?.code).toBe("validation");
    expect(calls).toHaveLength(0);
  });

  it("sends the trimmed description, or null when it is empty", async () => {
    const { client, calls } = makeClient(() => ({ data: { id: "report-1", status: "open" }, error: null }));
    const service = createReportsService(client);

    const first = await service.submitReport("listing-1", "prohibited", "  Not allowed  ");
    expect(first.data).toEqual({ id: "report-1", status: "open" });
    expect(calls[0]).toEqual({
      name: "submit_listing_report",
      args: { p_listing_id: "listing-1", p_reason: "prohibited", p_details: "Not allowed" },
    });

    await service.submitReport("listing-1", "other", "   ");
    expect(calls[1].args.p_details).toBeNull();
  });

  it("shows the message written by the server for a known refusal", async () => {
    const { client } = makeClient(() => ({
      data: null,
      error: dbError("23505", "You already have an open report for this listing"),
    }));
    const result = await createReportsService(client).submitReport("listing-1", "duplicate");
    expect(result.error?.code).toBe("duplicate");
    expect(result.error?.message).toBe("You already have an open report for this listing");
  });

  it("hides database text for an error the report functions did not write", async () => {
    const { client } = makeClient(() => ({
      data: null,
      error: dbError("XX000", "relation internal detail"),
    }));
    const result = await createReportsService(client).submitReport("listing-1", "other");
    expect(result.error?.message).toBe("The report could not be sent.");
  });

  it("maps the admin queue rows", async () => {
    const { client, calls } = makeClient(() => ({
      data: [
        {
          id: "report-1",
          listing_id: "listing-1",
          listing_title: "Desk lamp",
          listing_status: "approved",
          seller_id: "user-a",
          seller_name: "Seller A",
          reporter_id: "user-b",
          reporter_name: "User B",
          reason: "misleading",
          details: "Photo is not the item",
          status: "open",
          created_at: "2026-12-03T08:00:00Z",
          resolved_at: null,
          resolved_by: null,
          resolution_note: null,
        },
      ],
      error: null,
    }));
    const result = await createReportsService(client).fetchReports("open");
    expect(calls[0]).toEqual({ name: "admin_list_listing_reports", args: { p_status: "open" } });
    expect(result.data).toEqual([
      {
        id: "report-1",
        listingId: "listing-1",
        listingTitle: "Desk lamp",
        listingStatus: "approved",
        sellerId: "user-a",
        sellerName: "Seller A",
        reporterId: "user-b",
        reporterName: "User B",
        reason: "misleading",
        details: "Photo is not the item",
        status: "open",
        createdAt: "2026-12-03T08:00:00Z",
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
        listingDeleted: false,
        deletionReason: null,
        photoCleanupComplete: false,
      },
    ]);
  });

  it("refuses the queue to a student with the server's message", async () => {
    const { client } = makeClient(() => ({
      data: null,
      error: dbError("42501", "Only admins can see listing reports"),
    }));
    const result = await createReportsService(client).fetchReports();
    expect(result.error?.code).toBe("permission_denied");
    expect(result.error?.message).toBe("Only admins can see listing reports");
  });

  it("sends the decision and an empty note as null", async () => {
    const { client, calls } = makeClient(() => ({ data: { id: "report-1", status: "dismissed" }, error: null }));
    const result = await createReportsService(client).resolveReport("report-1", "dismissed", "  ");
    expect(result.data).toEqual({ id: "report-1", status: "dismissed" });
    expect(calls[0]).toEqual({
      name: "admin_resolve_listing_report",
      args: { p_report_id: "report-1", p_decision: "dismissed", p_note: null },
    });
  });

  it("loads listing evidence and distinguishes an empty photo list", async () => {
    const { client, calls } = makeClient(() => ({
      data: [{
        listing_id: "listing-1", listing_title: "Digital Multimeter", listing_status: "approved",
        seller_id: "seller-1", seller_name: "Seller", listing_description: "Working item",
        listing_type: "sell", listing_price: "2500", listing_price_period: null,
        listing_location: "Malabe", listing_condition: "Good", category_name: "Electronics",
        listing_created_at: "2026-12-03T08:00:00Z", photo_count: 0, listing_deleted: false,
      }],
      error: null,
    }));
    const result = await createReportsService(client).fetchReportEvidence("report-1");
    expect(calls[0]).toEqual({ name: "admin_get_listing_report_details", args: { p_report_id: "report-1" } });
    expect(result.data).toMatchObject({
      listingId: "listing-1", title: "Digital Multimeter", status: "approved",
      description: "Working item", price: 2500, photoCount: 0, photos: [], photosFailed: false, deleted: false,
    });
  });

  it("signs available listing evidence photos", async () => {
    const client = {
      rpc: vi.fn(async () => ({ data: [{
        listing_id: "listing-1", listing_title: "Desk lamp", listing_status: "rejected",
        seller_id: "seller-1", seller_name: "Seller", listing_description: "Lamp",
        listing_type: "sell", listing_price: 100, listing_price_period: null,
        listing_location: "Malabe", listing_condition: "Good", category_name: "Electronics",
        listing_created_at: null, photo_count: 1, listing_deleted: false,
      }], error: null })),
      functions: { invoke: vi.fn(async () => ({
        data: { photos: { "listing-1": [{ id: "photo-1", url: "https://photos.test/one.png", sortOrder: 0 }] } },
        error: null,
      })) },
    } as unknown as SupabaseClient;
    const result = await createReportsService(client).fetchReportEvidence("report-1");
    expect(result.data?.photos).toEqual([{ id: "photo-1", url: "https://photos.test/one.png", sortOrder: 0 }]);
    expect(result.data?.photosFailed).toBe(false);
  });

  it("validates corrective reasons and sends the trimmed reason to the admin RPC", async () => {
    const { client, calls } = makeClient(() => ({
      data: { listing_id: "listing-1", listing_status: "rejected", rejection_reason: "Add photos" },
      error: null,
    }));
    const service = createReportsService(client);
    expect((await service.returnListingForEdits("report-1", "  ")).error?.code).toBe("validation");
    const result = await service.returnListingForEdits("report-1", "  Add photos  ");
    expect(result.data).toEqual({ listingId: "listing-1", status: "rejected", reason: "Add photos" });
    expect(calls[0]).toEqual({
      name: "admin_return_reported_listing_for_edits",
      args: { p_report_id: "report-1", p_reason: "Add photos" },
    });
  });

  it("requires a deletion reason and caps it before calling the server", async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const service = createReportsService(client);
    expect((await service.deleteReportedListing("report-1", "  ")).error?.code).toBe("validation");
    expect((await service.deleteReportedListing("report-1", "x".repeat(MAX_REPORT_DELETION_REASON + 1))).error?.code).toBe("validation");
    expect(calls).toHaveLength(0);
  });

  it("retries photo cleanup through its dedicated admin read, without calling delete", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const remove = vi.fn(async () => ({ data: [], error: null }));
    const client = {
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (name === "admin_get_listing_deletion_cleanup") return {
          data: {
            listing_id: "listing-1",
            photo_storage_paths: ["seller/listing/photo.png"],
            storage_cleanup_complete: false,
          },
          error: null,
        };
        return { data: null, error: null };
      }),
      storage: { from: vi.fn(() => ({ remove })) },
    } as unknown as SupabaseClient;

    const result = await createReportsService(client).retryReportedListingPhotoCleanup("report-1");

    expect(result.data).toEqual({ listingId: "listing-1", deleted: true, photoCleanupComplete: true });
    expect(remove).toHaveBeenCalledWith(["seller/listing/photo.png"]);
    expect(calls).toEqual([
      { name: "admin_get_listing_deletion_cleanup", args: { p_report_id: "report-1" } },
      { name: "admin_complete_listing_deletion_cleanup", args: { p_listing_id: "listing-1" } },
    ]);
  });

  it("does not acknowledge retry cleanup when storage removal fails", async () => {
    const calls: string[] = [];
    const remove = vi.fn(async () => ({ data: null, error: { message: "storage unavailable" } }));
    const client = {
      rpc: vi.fn(async (name: string) => {
        calls.push(name);
        return {
          data: {
            listing_id: "listing-1",
            photo_storage_paths: ["seller/listing/photo.png"],
            storage_cleanup_complete: false,
          },
          error: null,
        };
      }),
      storage: { from: vi.fn(() => ({ remove })) },
    } as unknown as SupabaseClient;

    const result = await createReportsService(client).retryReportedListingPhotoCleanup("report-1");

    expect(result.data?.photoCleanupComplete).toBe(false);
    expect(calls).toEqual(["admin_get_listing_deletion_cleanup"]);
  });

  it("removes captured photo paths and only confirms cleanup after the server ack", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const remove = vi.fn(async () => ({ data: [], error: null }));
    const client = {
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (name === "admin_delete_reported_listing") return {
          data: { listing_id: "listing-1", deleted: true, photo_storage_paths: ["seller/listing/photo.png"], storage_cleanup_complete: false },
          error: null,
        };
        return { data: null, error: null };
      }),
      storage: { from: vi.fn(() => ({ remove })) },
    } as unknown as SupabaseClient;
    const result = await createReportsService(client).deleteReportedListing("report-1", "Policy violation");
    expect(result.data).toEqual({ listingId: "listing-1", deleted: true, photoCleanupComplete: true });
    expect(remove).toHaveBeenCalledWith(["seller/listing/photo.png"]);
    expect(calls).toEqual([
      { name: "admin_delete_reported_listing", args: { p_report_id: "report-1", p_reason: "Policy violation" } },
      { name: "admin_complete_listing_deletion_cleanup", args: { p_listing_id: "listing-1" } },
    ]);
  });
});
