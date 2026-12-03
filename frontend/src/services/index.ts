import type { SupabaseClient } from "@supabase/supabase-js";
import { createListingsService } from "./listings";
import { createMarketplaceService } from "./marketplace";
import { createModerationService } from "./moderation";
import { createProfileService } from "./profile";
import { createRatingsService } from "./ratings";
import { createReportsService } from "./reports";
import { createRequestsService } from "./requests";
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
    profile: createProfileService(client),
  };
}
