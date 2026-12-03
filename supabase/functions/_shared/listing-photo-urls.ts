// Shared logic for the `listing-photo-urls` Edge Function.
//
// The bucket `listing-review` is private. This module is the only place that
// turns a photo path into a link, and it does so only after two checks:
//
//   1. Who may see the listing (the approval check):
//        approved listing            -> anyone (guests included)
//        any listing of the caller   -> the seller who owns it
//        pending listing             -> an admin (the moderation queue)
//      Everything else is refused by leaving the listing out of the answer.
//
//   2. Whether the stored path really belongs to that listing. A path must be
//      `<listing.seller_id>/<listing.id>/<file name>` for the listing the row
//      is attached to. This repeats, independently of the database, the rule
//      in public.is_listing_image_path (migration 20261203090000): a row that
//      points into another user's folder or at another listing's photo, and a
//      legacy row with a malformed path, are dropped here and never reach
//      Storage. Nothing is deleted; the row is simply not signed.
//
// The service-role key is used here on the server and is never sent to a
// client. The file has no Deno-specific code so the local test server can run
// the exact same handler.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const PHOTO_BUCKET = "listing-review";
export const PHOTO_URL_TTL_SECONDS = 300;
export const MAX_LISTING_IDS = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Characters that must never appear in the file name part of a photo path. */
const FORBIDDEN_IN_FILE_NAME = new Set(["/", "\\", "?", "#", "%"]);

/**
 * The file name part of a photo path: one plain name, no folders, no
 * traversal, no URL characters, no control characters, no surrounding
 * whitespace, 1-255 characters. At least as strict as the database rule.
 */
export function isListingImageFileName(name: string): boolean {
  if (name.length < 1 || name.length > 255) return false;
  if (name === "." || name === "..") return false;
  if (name !== name.trim()) return false;

  for (const character of name) {
    if (FORBIDDEN_IN_FILE_NAME.has(character)) return false;
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || (code >= 127 && code <= 159)) return false;
  }

  return true;
}

/**
 * True when storagePath is exactly `<sellerId>/<listingId>/<fileName>` for the
 * given seller and listing. The two ids are compared exactly, as the database
 * stores them (lower-case UUID text).
 */
export function isListingImagePath(sellerId: string, listingId: string, storagePath: string): boolean {
  if (typeof storagePath !== "string" || storagePath.length > 512) return false;

  const parts = storagePath.split("/");
  if (parts.length !== 3) return false;
  if (parts[0] !== sellerId || parts[1] !== listingId) return false;

  return isListingImageFileName(parts[2]);
}

export type ListingRow = { id: string; seller_id: string; status: string };
export type ImageRow = { id: string; listing_id: string; storage_path: string; sort_order: number };
// storage-js returns the absolute `signedUrl` next to the raw `signedURL`.
export type SignedUrlResult = {
  signedUrl?: string | null;
  signedURL?: string;
  path?: string;
  error?: string;
};

export type PhotoUrlDeps = {
  /** Resolves the caller from the Authorization header. null means guest. */
  resolveCaller(request: Request): Promise<{ id: string } | null>;
  getListings(ids: string[]): Promise<ListingRow[]>;
  getRole(userId: string): Promise<string | null>;
  getImages(listingIds: string[]): Promise<ImageRow[]>;
  createSignedUrls(paths: string[], expiresIn: number): Promise<SignedUrlResult[]>;
};

export type CreateClient = (
  url: string,
  key: string,
  // deno-lint-ignore no-explicit-any
  options?: any,
) => SupabaseClient;

export type PhotoUrlConfig = {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
};

/** Builds the dependencies from a Supabase client factory (Deno or Node). */
export function createPhotoUrlDeps(
  createClient: CreateClient,
  config: PhotoUrlConfig,
): PhotoUrlDeps {
  const service = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    async resolveCaller(request) {
      const authorization = request.headers.get("Authorization");
      if (!authorization) return null;

      const caller = createClient(config.supabaseUrl, config.anonKey, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await caller.auth.getUser();
      if (error || !data.user) return null;
      return { id: data.user.id };
    },

    async getListings(ids) {
      const { data, error } = await service
        .from("listings")
        .select("id, seller_id, status")
        .in("id", ids);
      if (error) throw error;
      return (data ?? []) as ListingRow[];
    },

    async getRole(userId) {
      const { data, error } = await service
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return (data as { role: string } | null)?.role ?? null;
    },

    async getImages(listingIds) {
      const { data, error } = await service
        .from("listing_images")
        .select("id, listing_id, storage_path, sort_order")
        .in("listing_id", listingIds)
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ImageRow[];
    },

    async createSignedUrls(paths, expiresIn) {
      const { data, error } = await service.storage
        .from(PHOTO_BUCKET)
        .createSignedUrls(paths, expiresIn);
      if (error) throw error;
      return (data ?? []) as SignedUrlResult[];
    },
  };
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });

export type PhotoLink = { id: string; url: string; sortOrder: number };
export type PhotoUrlResponse = {
  photos: Record<string, PhotoLink[]>;
  expiresIn: number;
};

export function createListingPhotoUrlsHandler(deps: PhotoUrlDeps) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "POST") {
      return json(405, { error: "Use POST" });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json(400, { error: "Request body must be JSON" });
    }

    const listingIds = (body as { listingIds?: unknown } | null)?.listingIds;
    if (
      !Array.isArray(listingIds) ||
      listingIds.length === 0 ||
      listingIds.length > MAX_LISTING_IDS ||
      listingIds.some((id) => typeof id !== "string" || !UUID.test(id))
    ) {
      return json(400, {
        error: `listingIds must be 1-${MAX_LISTING_IDS} listing UUIDs`,
      });
    }

    try {
      const ids = [...new Set(listingIds as string[])];
      const caller = await deps.resolveCaller(request);
      const listings = await deps.getListings(ids);
      const role = caller ? await deps.getRole(caller.id) : null;
      const isAdmin = role === "admin";

      // The approval check. Anything that fails it is simply not returned.
      const allowed = listings.filter((listing) => {
        if (listing.status === "approved") return true;
        if (caller && listing.seller_id === caller.id) return true;
        if (isAdmin && listing.status === "pending") return true;
        return false;
      });

      const photos: Record<string, PhotoLink[]> = {};
      const allowedIds = allowed.map((listing) => listing.id);

      if (allowedIds.length > 0) {
        const images = await deps.getImages(allowedIds);
        const listingById = new Map(allowed.map((listing) => [listing.id, listing]));

        // Second check: the path must belong to the listing the row is
        // attached to. Rows that fail are not signed.
        const signable = images.filter((image) => {
          const listing = listingById.get(image.listing_id);
          return Boolean(listing) && isListingImagePath(listing!.seller_id, listing!.id, image.storage_path);
        });

        if (signable.length !== images.length) {
          // Server-side only; no paths or ids are sent to the browser.
          console.warn(
            `[listing-photo-urls] skipped ${images.length - signable.length} photo row(s) whose path does not match the listing`,
          );
        }

        if (signable.length > 0) {
          const signed = await deps.createSignedUrls(
            signable.map((image) => image.storage_path),
            PHOTO_URL_TTL_SECONDS,
          );

          signable.forEach((image, index) => {
            const result = signed[index];
            if (!result?.signedUrl) return;
            // Defensive: a link is only used when it is for the path asked for.
            if (result.path !== undefined && result.path !== image.storage_path) return;
            (photos[image.listing_id] ??= []).push({
              id: image.id,
              url: result.signedUrl,
              sortOrder: image.sort_order,
            });
          });
        }
      }

      return json(200, { photos, expiresIn: PHOTO_URL_TTL_SECONDS } satisfies PhotoUrlResponse);
    } catch (error) {
      // Logged on the server only; never leak database or storage details to
      // the browser.
      console.error("[listing-photo-urls] failed:", error);
      return json(500, { error: "Could not create photo links" });
    }
  };
}
