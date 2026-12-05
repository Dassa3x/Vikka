import { createClient } from "@supabase/supabase-js";
import {
  createListingPhotoUrlsHandler,
  createPhotoUrlDeps,
  type CreateClient,
  type PhotoUrlResponse,
} from "../../../supabase/functions/_shared/listing-photo-urls.ts";

export type FunctionsHostConfig = {
  /** Loopback URL the function uses to reach this server. */
  url: string;
  publishableKey: string;
  serviceRoleKey: string;
};

/**
 * Runs the Edge Function handlers in supabase/functions against this server.
 * The handlers reach the database through the normal HTTP API, exactly as
 * they do on Supabase, so the approval check is exercised for real.
 */
export function createFunctionsHost(config: FunctionsHostConfig) {
  const listingPhotoUrls = createListingPhotoUrlsHandler(
    createPhotoUrlDeps(createClient as unknown as CreateClient, {
      supabaseUrl: config.url,
      anonKey: config.publishableKey,
      serviceRoleKey: config.serviceRoleKey,
    }),
  );

  return async function handle(
    request: Request,
    pathname: string,
    /** Base URL the browser used, for links returned to the browser. */
    publicBase: string,
  ): Promise<Response> {
    const name = pathname.replace(/^\/functions\/v1\//, "").split("/")[0];
    if (name !== "listing-photo-urls") {
      return Response.json({ error: "Function not found" }, { status: 404 });
    }

    const response = await listingPhotoUrls(request);
    if (response.status !== 200 || publicBase === config.url) return response;

    // The function signs through the loopback URL; point the links at the
    // address the browser can reach (for example the Vite proxy).
    const body = (await response.json()) as PhotoUrlResponse;
    for (const photos of Object.values(body.photos ?? {})) {
      for (const photo of photos) {
        if (photo.url.startsWith(config.url)) {
          photo.url = publicBase + photo.url.slice(config.url.length);
        }
      }
    }
    return Response.json(body, { status: 200, headers: { "cache-control": "no-store" } });
  };
}
