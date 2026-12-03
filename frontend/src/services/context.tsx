import { createContext, useContext, type ReactNode } from "react";
import type { ListingsService } from "./listings";
import type { MarketplaceService } from "./marketplace";
import type { ModerationService } from "./moderation";
import type { ProfileService } from "./profile";
import type { RatingsService } from "./ratings";
import type { ReportsService } from "./reports";
import type { RequestsService } from "./requests";

/**
 * The services, created once from the Supabase client and shared
 * through React context. Tests and the local server pass their own instance.
 */
export type Services = {
  listings: ListingsService;
  marketplace: MarketplaceService;
  moderation: ModerationService;
  requests: RequestsService;
  reports: ReportsService;
  ratings: RatingsService;
  profile: ProfileService;
};

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({ services, children }: { services: Services | null; children: ReactNode }) {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

/** null means the backend environment variables are not configured. */
export function useServices(): Services | null {
  return useContext(ServicesContext);
}
