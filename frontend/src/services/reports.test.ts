import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MAX_REPORT_DETAILS, createReportsService } from "./reports";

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
});
