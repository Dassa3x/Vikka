import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createRequestsService } from "./requests";
import { createRatingsService } from "./ratings";
import { createReportsService } from "./reports";
it.each([{}, null, { id: "fake", status: "unexpected" }])("rejects incomplete mutation response %j", async data => {
  const client = { rpc: vi.fn().mockResolvedValue({ data, error: null }) } as unknown as SupabaseClient;
  expect((await createRequestsService(client).submitRequest("l1")).error).not.toBeNull();
  expect((await createReportsService(client).submitReport("l1", "misleading", "")).error).not.toBeNull();
  expect((await createRatingsService(client).submitRating("r1", 4, "")).error).not.toBeNull();
});
