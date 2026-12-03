import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MAX_RATING_COMMENT, createRatingsService } from "./ratings";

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

describe("ratings service", () => {
  it("refuses a score outside 1 to 5 without calling the server", async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const service = createRatingsService(client);
    for (const score of [0, 6, 2.5]) {
      expect((await service.submitRating("request-1", score)).error?.code).toBe("validation");
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses a comment longer than the limit without calling the server", async () => {
    const { client, calls } = makeClient(() => ({ data: null, error: null }));
    const result = await createRatingsService(client).submitRating(
      "request-1",
      5,
      "x".repeat(MAX_RATING_COMMENT + 1),
    );
    expect(result.error?.message).toMatch(/500 characters or fewer/);
    expect(calls).toHaveLength(0);
  });

  it("sends the trimmed comment, or null when it is empty", async () => {
    const { client, calls } = makeClient(() => ({
      data: { id: "rating-1", request_id: "request-1", ratee_id: "user-a", score: 4 },
      error: null,
    }));
    const service = createRatingsService(client);

    const result = await service.submitRating("request-1", 4, "  Paid on time  ");
    expect(result.data).toEqual({ id: "rating-1", requestId: "request-1", rateeId: "user-a", score: 4 });
    expect(calls[0]).toEqual({
      name: "submit_rating",
      args: { p_request_id: "request-1", p_score: 4, p_comment: "Paid on time" },
    });

    await service.submitRating("request-1", 5, "   ");
    expect(calls[1].args.p_comment).toBeNull();
  });

  it("shows the message written by the server for a known refusal", async () => {
    const { client } = makeClient(() => ({
      data: null,
      error: dbError("22023", "Only a completed request can be rated"),
    }));
    const result = await createRatingsService(client).submitRating("request-1", 5);
    expect(result.error?.code).toBe("invalid");
    expect(result.error?.message).toBe("Only a completed request can be rated");
  });

  it("hides database text for an error the rating functions did not write", async () => {
    const { client } = makeClient(() => ({ data: null, error: dbError("XX000", "index internal detail") }));
    const result = await createRatingsService(client).submitRating("request-1", 5);
    expect(result.error?.message).toBe("The rating could not be saved.");
  });

  it("maps the ratings of the user", async () => {
    const { client, calls } = makeClient(() => ({
      data: [
        {
          id: "rating-1",
          request_id: "request-1",
          listing_id: "listing-1",
          listing_title: "Desk lamp",
          rater_id: "user-b",
          rater_name: "User B",
          ratee_id: "user-a",
          ratee_name: "Seller A",
          score: 5,
          comment: "Exactly as described",
          created_at: "2026-12-03T08:00:00Z",
        },
      ],
      error: null,
    }));
    const result = await createRatingsService(client).fetchMyRatings("received");
    expect(calls[0]).toEqual({ name: "list_my_ratings", args: { p_direction: "received" } });
    expect(result.data).toEqual([
      {
        id: "rating-1",
        requestId: "request-1",
        listingId: "listing-1",
        listingTitle: "Desk lamp",
        raterId: "user-b",
        raterName: "User B",
        rateeId: "user-a",
        rateeName: "Seller A",
        score: 5,
        comment: "Exactly as described",
        createdAt: "2026-12-03T08:00:00Z",
      },
    ]);
  });

  it("reads the public summary and returns null when the listing is not published", async () => {
    const { client, calls } = makeClient((name, args) =>
      name === "listing_rating_summary" && args.p_listing_id === "listing-1"
        ? { data: [{ seller_id: "user-a", average_score: "4.5", rating_count: 2 }], error: null }
        : { data: [], error: null },
    );
    const service = createRatingsService(client);

    const summary = await service.fetchListingRating("listing-1");
    expect(calls[0]).toEqual({ name: "listing_rating_summary", args: { p_listing_id: "listing-1" } });
    expect(summary.data).toEqual({ sellerId: "user-a", averageScore: 4.5, ratingCount: 2 });

    expect((await service.fetchListingRating("listing-2")).data).toBeNull();
  });
});
