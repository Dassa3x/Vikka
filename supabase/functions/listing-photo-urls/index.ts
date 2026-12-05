// Edge Function: short-lived signed URLs for listing photos.
//
// Deploy:  supabase functions deploy listing-photo-urls
// Config:  supabase/config.toml sets verify_jwt = false for this function, so
//          guests can load approved photos. The function resolves the caller
//          itself and only signs what the approval check in
//          ../_shared/listing-photo-urls.ts allows.
//
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected
// by Supabase. The service-role key stays on the server.

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createListingPhotoUrlsHandler,
  createPhotoUrlDeps,
} from "../_shared/listing-photo-urls.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!supabaseUrl || !anonKey || !serviceRoleKey) {
  throw new Error("Supabase environment variables are missing.");
}

Deno.serve(
  createListingPhotoUrlsHandler(
    createPhotoUrlDeps(createClient, { supabaseUrl, anonKey, serviceRoleKey }),
  ),
);
