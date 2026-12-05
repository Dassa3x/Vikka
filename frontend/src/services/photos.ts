/**
 * Photo links for listings (Malsha, Day 1).
 *
 * The `listing-review` bucket is private, so the browser can never build a
 * photo URL itself. This module is the single place that asks the
 * `listing-photo-urls` Edge Function for short-lived signed links. The
 * function checks approval and the photo path on the server and only returns
 * links for listings the caller may see.
 *
 * The function accepts at most 50 listing ids per request. A page can show
 * more listings than that (browse shows up to 60), so ids are de-duplicated,
 * split into batches of at most PHOTO_BATCH_SIZE and the answers are merged.
 *
 * A batch that fails never hides the listings: the result always carries the
 * photos that did load, and `failedListingIds` says which listings still need
 * another try. "No photos" (an empty list) and "photo loading failed" (the id
 * is in `failedListingIds`) are therefore different states.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PartialResult, ServiceError } from "./types";

export type ListingPhoto = {
  id: string;
  url: string;
  sortOrder: number;
};

export const PHOTO_URL_TTL_SECONDS = 300;

/**
 * Listing ids per request. Must not exceed MAX_LISTING_IDS in
 * supabase/functions/_shared/listing-photo-urls.ts.
 */
export const PHOTO_BATCH_SIZE = 50;

export type SignedPhotos = {
  /** Listing id -> its photos, sorted by sortOrder. Missing means no photos. */
  photos: Record<string, ListingPhoto[]>;
  /** Listing ids whose photo links could not be loaded. */
  failedListingIds: string[];
};

export type SignedPhotosResult = PartialResult<SignedPhotos>;

const photoError = (cause: unknown, message: string): ServiceError => ({
  code: "photo_urls_failed",
  message,
  cause,
  retryable: true,
});

/** Splits ids into batches of at most `size`, keeping their order. */
export function chunkListingIds(ids: string[], size: number = PHOTO_BATCH_SIZE): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += size) {
    batches.push(ids.slice(index, index + size));
  }
  return batches;
}

/**
 * Signed photo links for the given listings.
 *
 * Ids are de-duplicated first, so the same listing is never requested twice.
 * Batches are sent one after another; a failed batch is recorded and the
 * remaining batches are still requested.
 */
export async function fetchSignedPhotos(
  client: SupabaseClient,
  listingIds: string[],
): Promise<SignedPhotosResult> {
  const ids = Array.from(
    new Set(listingIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
  );

  const photos: Record<string, ListingPhoto[]> = {};
  const failedListingIds: string[] = [];
  if (ids.length === 0) return { data: { photos, failedListingIds }, error: null };

  const batches = chunkListingIds(ids);
  let firstError: ServiceError | null = null;

  for (const batch of batches) {
    try {
      const { data, error } = await client.functions.invoke<{
        photos?: Record<string, ListingPhoto[]>;
        expiresIn?: number;
      }>("listing-photo-urls", { body: { listingIds: batch } });

      if (error) {
        failedListingIds.push(...batch);
        firstError ??= photoError(error, "Photos are temporarily unavailable.");
        continue;
      }

      const batchPhotos = data?.photos ?? {};
      for (const list of Object.values(batchPhotos)) list.sort((a, b) => a.sortOrder - b.sortOrder);
      Object.assign(photos, batchPhotos);
    } catch (error) {
      failedListingIds.push(...batch);
      firstError ??= photoError(error, "Photos are temporarily unavailable.");
    }
  }

  // Some batches succeeded: the message says so, and the listing data stays.
  if (firstError && failedListingIds.length < ids.length) {
    firstError = { ...firstError, message: "Some photos could not be loaded." };
  }

  return { data: { photos, failedListingIds }, error: firstError };
}
