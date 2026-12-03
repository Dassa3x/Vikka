import type { SupabaseClient } from "@supabase/supabase-js";
import { createListingsService } from "./listings";
import { createMarketplaceService } from "./marketplace";
import { createModerationService } from "./moderation";
import { createNotificationsService } from "./notifications";
import { createProfileService } from "./profile";
import { createRatingsService } from "./ratings";
import { createReportsService } from "./reports";
import { createRequestsService } from "./requests";
import { createWishlistService } from "./wishlist";
import type { Services } from "./context";

/** Builds every service from one Supabase client. */
export function createServices(client: SupabaseClient): Services {
  return {
    listings: createListingsService(client),
    marketplace: createMarketplaceService(client),
    moderation: createModerationService(client),
    requests: createRequestsService(client),
    reports: createReportsService(client),
    ratings: createRatingsService(client),
    wishlist: createWishlistService(client),
    notifications: createNotificationsService(client),
    profile: createProfileService(client),
  };
}
