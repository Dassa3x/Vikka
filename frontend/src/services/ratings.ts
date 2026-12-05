/**
 * Ratings.
 *
 * Either participant of a completed request may leave one rating for the
 * other; it cannot be edited or removed. The public sees only the average
 * score and the number of ratings of a seller, never who rated.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export const MAX_RATING_COMMENT = 500;
export const RATING_SCORES = [1, 2, 3, 4, 5] as const;

export type RatingDirection = "received" | "given" | "all";

export type Rating = {
  id: string;
  requestId: string;
  listingId: string;
  listingTitle: string;
  raterId: string;
  raterName: string;
  rateeId: string;
  rateeName: string;
  score: number;
  comment: string | null;
  createdAt: string;
};

export type RatingActionResult = { id: string; requestId: string; rateeId: string; score: number };

export type ListingRating = { sellerId: string; averageScore: number; ratingCount: number };

type RatingRow = {
  id: string;
  request_id: string;
  listing_id: string;
  listing_title: string | null;
  rater_id: string;
  rater_name: string | null;
  ratee_id: string;
  ratee_name: string | null;
  score: number;
  comment: string | null;
  created_at: string;
};

/** Messages written by the rating functions are safe to show as they are. */
function ratingError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "22023", "23505"].includes(raw?.code ?? "");
  return fail({
    ...service,
    code: known
      ? raw?.code === "42501"
        ? "permission_denied"
        : raw?.code === "23505"
          ? "duplicate"
          : "invalid"
      : service.code,
    message: known ? (raw?.message ?? fallback) : service.code === "unknown" ? fallback : service.message,
  });
}

export function createRatingsService(client: SupabaseClient) {
  async function submitRating(
    requestId: string,
    score: number,
    comment?: string,
  ): Promise<ServiceResult<RatingActionResult>> {
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return fail({ code: "validation", message: "Choose a score from 1 to 5." });
    }
    const trimmed = (comment ?? "").trim();
    if (trimmed.length > MAX_RATING_COMMENT) {
      return fail({
        code: "validation",
        message: `The comment must be ${MAX_RATING_COMMENT} characters or fewer.`,
      });
    }

    try {
      const { data, error } = await client.rpc("submit_rating", {
        p_request_id: requestId,
        p_score: score,
        p_comment: trimmed || null,
      });
      if (error) return ratingError(error, "The rating could not be saved.");
      const row = data as { id: string; request_id: string; ratee_id: string; score: number };
      if (!row || !row.id || row.request_id !== requestId || !row.ratee_id || !RATING_SCORES.includes(row.score as 1 | 2 | 3 | 4 | 5)) throw new Error("Unconfirmed rating response");
      return ok({ id: row.id, requestId: row.request_id, rateeId: row.ratee_id, score: row.score });
    } catch (error) {
      return ratingError(error, "The rating could not be saved. Please try again.");
    }
  }

  async function fetchMyRatings(direction: RatingDirection = "received"): Promise<ServiceResult<Rating[]>> {
    try {
      const { data, error } = await client.rpc("list_my_ratings", { p_direction: direction });
      if (error) return ratingError(error, "Your ratings could not be loaded.");
      return ok(
        ((data ?? []) as RatingRow[]).map((row) => ({
          id: row.id,
          requestId: row.request_id,
          listingId: row.listing_id,
          listingTitle: row.listing_title ?? "Listing",
          raterId: row.rater_id,
          raterName: row.rater_name ?? "Unknown",
          rateeId: row.ratee_id,
          rateeName: row.ratee_name ?? "Unknown",
          score: Number(row.score),
          comment: row.comment,
          createdAt: row.created_at,
        })),
      );
    } catch (error) {
      return ratingError(error, "Your ratings could not be loaded. Please try again.");
    }
  }

  /** Average score and number of ratings of the seller of a published listing. */
  async function fetchListingRating(listingId: string): Promise<ServiceResult<ListingRating | null>> {
    try {
      const { data, error } = await client.rpc("listing_rating_summary", { p_listing_id: listingId });
      if (error) return ratingError(error, "The seller rating could not be loaded.");
      const row = ((data ?? []) as Array<{ seller_id: string; average_score: number | string; rating_count: number }>)[0];
      if (!row) return ok(null);
      return ok({
        sellerId: row.seller_id,
        averageScore: Number(row.average_score),
        ratingCount: Number(row.rating_count),
      });
    } catch (error) {
      return ratingError(error, "The seller rating could not be loaded. Please try again.");
    }
  }

  return { submitRating, fetchMyRatings, fetchListingRating };
}

export type RatingsService = ReturnType<typeof createRatingsService>;
