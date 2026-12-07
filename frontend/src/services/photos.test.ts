import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createListingPhotoUrlsHandler, isListingImageFileName, isListingImagePath } from "../../../supabase/functions/_shared/listing-photo-urls";
import { PHOTO_BATCH_SIZE, chunkListingIds, fetchSignedPhotos } from "./photos";

const SELLER = "a6000000-0000-4000-8000-000000000001";
const LISTING = "b6000000-0000-4000-8000-000000000001";

const photo = (id: string, sortOrder: number) => ({ id, url: `https://photos.test/${id}`, sortOrder });

/** A client whose only method is the Edge Function call. */
const clientWith = (invoke: ReturnType<typeof vi.fn>): SupabaseClient =>
  ({ functions: { invoke } }) as unknown as SupabaseClient;

const answer = (photos: Record<string, ReturnType<typeof photo>[]>) => ({ data: { photos }, error: null });

describe("chunkListingIds", () => {
  it("splits into batches of at most the batch size and keeps the order", () => {
    const ids = Array.from({ length: 121 }, (_, index) => `id-${index}`);

    const batches = chunkListingIds(ids, 50);

    expect(batches.map((batch) => batch.length)).toEqual([50, 50, 21]);
    expect(batches.flat()).toEqual(ids);
  });

  it("uses the documented batch size by default", () => {
    expect(chunkListingIds(["a", "b"]).every((batch) => batch.length <= PHOTO_BATCH_SIZE)).toBe(true);
    expect(PHOTO_BATCH_SIZE).toBe(50);
  });
});

describe("fetchSignedPhotos", () => {
  it("makes no request for an empty list", async () => {
    const invoke = vi.fn();

    const result = await fetchSignedPhotos(clientWith(invoke), []);

    expect(invoke).not.toHaveBeenCalled();
    expect(result).toEqual({ data: { photos: {}, failedListingIds: [] }, error: null });
  });

  it("sends one batch for up to 50 ids, de-duplicated, and sorts each list", async () => {
    const invoke = vi.fn(async () =>
      answer({ [LISTING]: [photo("second", 2), photo("first", 1)] }),
    );

    const result = await fetchSignedPhotos(clientWith(invoke), [LISTING, LISTING, ""]);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("listing-photo-urls", { body: { listingIds: [LISTING] } });
    expect(result.data.photos[LISTING].map((item) => item.id)).toEqual(["first", "second"]);
    expect(result.error).toBeNull();
  });

  it("merges batches and never asks for more than 50 ids at once", async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `listing-${index}`);
    const invoke = vi.fn(async (_name: string, options: { body: { listingIds: string[] } }) => {
      expect(options.body.listingIds.length).toBeLessThanOrEqual(50);
      return answer(Object.fromEntries(options.body.listingIds.map((id) => [id, [photo(id, 0)]])));
    });

    const result = await fetchSignedPhotos(clientWith(invoke), ids);

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(Object.keys(result.data.photos)).toHaveLength(60);
    expect(result.data.failedListingIds).toEqual([]);
    expect(result.error).toBeNull();
  });

  it("keeps what loaded and reports the listings of a failed batch", async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `listing-${index}`);
    const invoke = vi.fn(async (_name: string, options: { body: { listingIds: string[] } }) => {
      if (options.body.listingIds.length === 50) return { data: null, error: new Error("unavailable") };
      return answer(Object.fromEntries(options.body.listingIds.map((id) => [id, [photo(id, 0)]])));
    });

    const result = await fetchSignedPhotos(clientWith(invoke), ids);

    expect(result.data.failedListingIds).toEqual(ids.slice(0, 50));
    expect(Object.keys(result.data.photos)).toEqual(ids.slice(50));
    expect(result.error?.message).toBe("Some photos could not be loaded.");
    expect(result.error?.retryable).toBe(true);
  });

  it("marks every listing as failed when the only batch fails", async () => {
    const invoke = vi.fn(async () => ({ data: null, error: new Error("unavailable") }));

    const result = await fetchSignedPhotos(clientWith(invoke), [LISTING]);

    expect(result.data.photos).toEqual({});
    expect(result.data.failedListingIds).toEqual([LISTING]);
    expect(result.error?.message).toBe("Photos are temporarily unavailable.");
  });

  it("treats a thrown network error like a failed batch", async () => {
    const invoke = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    const result = await fetchSignedPhotos(clientWith(invoke), [LISTING]);

    expect(result.data.failedListingIds).toEqual([LISTING]);
    expect(result.error?.code).toBe("photo_urls_failed");
  });
});

describe("admin moderation photo access", () => {
  it("lets admins inspect photos of a reported listing after it leaves public view", async () => {
    const createSignedUrls = vi.fn(async (paths: string[]) => paths.map(path => ({
      signedUrl: `https://signed.test/${path}`,
      path,
    })));
    const handler = createListingPhotoUrlsHandler({
      resolveCaller: async () => ({ id: "admin-user" }),
      getListings: async ids => ids.map(id => ({ id, seller_id: SELLER, status: "rejected" })),
      getRole: async () => "admin",
      getImages: async () => [{
        id: "photo-1", listing_id: LISTING, storage_path: `${SELLER}/${LISTING}/front.jpg`, sort_order: 0,
      }],
      createSignedUrls,
    });

    const response = await handler(new Request("https://supabase.test/functions/v1/listing-photo-urls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listingIds: [LISTING] }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.photos[LISTING]).toEqual([{
      id: "photo-1", url: `https://signed.test/${SELLER}/${LISTING}/front.jpg`, sortOrder: 0,
    }]);
    expect(createSignedUrls).toHaveBeenCalledWith([`${SELLER}/${LISTING}/front.jpg`], expect.any(Number));
  });

  it("does not sign an approved-awaiting-payment listing photo for a buyer", async () => {
    const createSignedUrls = vi.fn();
    const handler = createListingPhotoUrlsHandler({
      resolveCaller: async () => ({ id: "buyer-user" }),
      getListings: async ids => ids.map(id => ({ id, seller_id: SELLER, status: "awaiting_payment" })),
      getRole: async () => "buyer",
      getImages: async () => [{
        id: "photo-1", listing_id: LISTING, storage_path: `${SELLER}/${LISTING}/front.jpg`, sort_order: 0,
      }],
      createSignedUrls,
    });

    const response = await handler(new Request("https://supabase.test/functions/v1/listing-photo-urls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listingIds: [LISTING] }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ photos: {}, expiresIn: expect.any(Number) });
    expect(createSignedUrls).not.toHaveBeenCalled();
  });

  it("does not expose a rejected listing photo to a non-admin", async () => {
    const createSignedUrls = vi.fn();
    const handler = createListingPhotoUrlsHandler({
      resolveCaller: async () => ({ id: "student-user" }),
      getListings: async ids => ids.map(id => ({ id, seller_id: SELLER, status: "rejected" })),
      getRole: async () => "buyer",
      getImages: async () => [{
        id: "photo-1", listing_id: LISTING, storage_path: `${SELLER}/${LISTING}/front.jpg`, sort_order: 0,
      }],
      createSignedUrls,
    });

    const response = await handler(new Request("https://supabase.test/functions/v1/listing-photo-urls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listingIds: [LISTING] }),
    }));
    const body = await response.json();

    expect(body.photos).toEqual({});
    expect(createSignedUrls).not.toHaveBeenCalled();
  });
});

describe("the Edge Function's path check", () => {
  it("accepts exactly sellerId/listingId/fileName", () => {
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/front.jpg`)).toBe(true);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/front image (1).png`)).toBe(true);
  });

  it("refuses another seller's folder, another listing and malformed paths", () => {
    const otherSeller = "a6000000-0000-4000-8000-000000000002";
    const otherListing = "b6000000-0000-4000-8000-000000000002";

    expect(isListingImagePath(SELLER, LISTING, `${otherSeller}/${LISTING}/front.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${otherListing}/front.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/nested/front.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/..`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/../${otherListing}/x.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, ` ${SELLER}/${LISTING}/front.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/front.jpg `)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/a?b.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/a#b.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/a%2fb.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/a\\b.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/a\u0000b.jpg`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/${"x".repeat(256)}`)).toBe(false);
    expect(isListingImagePath(SELLER, LISTING, `${SELLER}/${LISTING}/${"x".repeat(255)}`)).toBe(true);
    expect(isListingImagePath(SELLER, LISTING, "")).toBe(false);
  });

  it("checks file names on their own", () => {
    expect(isListingImageFileName("front.jpg")).toBe(true);
    expect(isListingImageFileName(".")).toBe(false);
    expect(isListingImageFileName("..")).toBe(false);
    expect(isListingImageFileName("")).toBe(false);
    expect(isListingImageFileName("a/b")).toBe(false);
  });
});
