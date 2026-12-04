-- Vikka.lk: let the listing-photo-urls Edge Function read what it needs.
--
-- Defect found on staging on 04 Dec 2026: `POST /functions/v1/listing-photo-urls`
-- returned 500 for a valid request, because PostgREST answered
-- "permission denied for table listings" even though the function connects with
-- the service-role key. Every migration so far granted on anon/authenticated
-- only; nothing ever granted SELECT on the listings schema to service_role, so
-- on a hosted project that role only holds the default
-- REFERENCES/TRIGGER/TRUNCATE. The local test harness hid this because
-- tools/local-supabase/src/bootstrap.ts runs
-- "grant all on all tables in schema public to service_role".
--
-- The function needs exactly three things with the service key:
--   listings      (id, seller_id, status)          - the approval check
--   user_roles    (user_id, role)                  - is the caller an admin
--   listing_images(id, listing_id, storage_path,
--                  sort_order)                     - which objects to sign
-- It is granted the minimum columns for that work, not ALL, so the service key
-- still cannot read profile data or anything else through this path. RLS is not
-- relaxed: service_role bypasses RLS by definition on Supabase, which is why
-- the column list is kept narrow here instead of granting the whole table.
--
-- PostgREST checks SELECT on every column a request *touches*, not only the
-- ones it returns: the admin check filters with
-- `.eq("user_id", ...)` and returns `role`, so user_id must be granted as well
-- even though it is never sent to the browser. Missing it produced
-- "permission denied for table user_roles" for any signed-in caller.

begin;

grant select (id, seller_id, status) on public.listings to service_role;
grant select (user_id, role) on public.user_roles to service_role;
grant select (id, listing_id, storage_path, sort_order) on public.listing_images to service_role;

commit;
