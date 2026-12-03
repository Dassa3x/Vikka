/**
 * Photo links for listings (Malsha, Day 1).
 *
 * The `listing-review` bucket is private, so the browser can never build a
 * photo URL itself. This module is the single place that asks the
 * `listing-photo-urls` Edge Function for short-lived signed links. The
 * function checks approval on the server and only returns links for listings
 * the caller may see.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fail, ok, type ServiceResult } from "./types";

export type ListingPhoto = {
  id: string;
  url: string;
  sortOrder: number;
};

export const PHOTO_URL_TTL_SECONDS = 300;

export async function fetchSignedPhotos(
  client: SupabaseClient,
  listingIds: string[],
): Promise<ServiceResult<Record<string, ListingPhoto[]>>> {
  const ids = Array.from(new Set(listingIds.filter(Boolean)));
  if (ids.length === 0) return ok({});

  try {
    const { data, error } = await client.functions.invoke<{
      photos?: Record<string, ListingPhoto[]>;
      expiresIn?: number;
    }>("listing-photo-urls", { body: { listingIds: ids } });

    if (error) {
      return fail({
        code: "photo_urls_failed",
        message: "Photos are temporarily unavailable.",
        cause: error,
        retryable: true,
      });
    }

    const photos = data?.photos ?? {};
    for (const list of Object.values(photos)) list.sort((a, b) => a.sortOrder - b.sortOrder);
    return ok(photos);
  } catch (error) {
    return fail({
      code: "photo_urls_failed",
      message: "Photos are temporarily unavailable.",
      cause: error,
      retryable: true,
    });
  }
}
