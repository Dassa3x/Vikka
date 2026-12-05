begin;

-- Service-role privileges for the photo-link Edge Function (04 Dec 2026).
--
-- Regression test for the staging defect found on 04 Dec 2026:
-- `POST /functions/v1/listing-photo-urls` answered 500 with
-- "permission denied for table listings" because nothing ever granted the
-- service role SELECT on the listings schema. The local harness hid it by
-- running "grant all on all tables in schema public to service_role" after the
-- migrations, which the platform does not do.
--
-- Without migration 20261204120000 every assertion below fails: the service
-- role is left with only REFERENCES, TRIGGER and TRUNCATE on these tables.
--
-- The function reads exactly three things with the service key:
--   public.listings      (id, seller_id, status)              - approval check
--   public.user_roles    (role)                               - admin check
--   public.listing_images(id, listing_id, storage_path,
--                         sort_order)                         - objects to sign
-- The grant is per column, so the same role cannot read profile data.

select plan(10);

-- ===== The three queries the function runs are permitted =====

select ok(
  has_column_privilege('service_role', 'public.listings', 'id', 'SELECT')
  and has_column_privilege('service_role', 'public.listings', 'seller_id', 'SELECT')
  and has_column_privilege('service_role', 'public.listings', 'status', 'SELECT'),
  'The service role may read the three listings columns the approval check needs'
);

select ok(
  has_column_privilege('service_role', 'public.user_roles', 'role', 'SELECT'),
  'The service role may read user_roles.role for the admin check'
);

-- PostgREST needs SELECT on a column the request filters with, not only on the
-- columns it returns. The admin check filters on user_id and returns role.
select ok(
  has_column_privilege('service_role', 'public.user_roles', 'user_id', 'SELECT'),
  'The service role may filter user_roles by user_id'
);

select ok(
  has_column_privilege('service_role', 'public.listing_images', 'id', 'SELECT')
  and has_column_privilege('service_role', 'public.listing_images', 'listing_id', 'SELECT')
  and has_column_privilege('service_role', 'public.listing_images', 'storage_path', 'SELECT')
  and has_column_privilege('service_role', 'public.listing_images', 'sort_order', 'SELECT'),
  'The service role may read the four listing_images columns the function signs'
);

-- ===== The grant stays narrow =====

select ok(
  has_table_privilege('service_role', 'public.listings', 'SELECT') is false,
  'The listings grant is per column, not table-wide'
);

select ok(
  has_table_privilege('service_role', 'public.listing_images', 'SELECT') is false,
  'The listing_images grant is per column, not table-wide'
);

select ok(
  has_column_privilege('service_role', 'public.listings', 'description', 'SELECT') is false,
  'The service role cannot read listing descriptions through this path'
);

select ok(
  has_column_privilege('service_role', 'public.profiles', 'registration_no', 'SELECT') is false,
  'The grant adds no access to profile registration numbers'
);

-- ===== Client access is unchanged =====

select ok(
  has_table_privilege('anon', 'public.listings', 'SELECT')
  and has_table_privilege('authenticated', 'public.listings', 'SELECT'),
  'Guests and signed-in users keep their read access to listings'
);

select ok(
  has_column_privilege('service_role', 'public.listings', 'title', 'SELECT') is false,
  'The service role still cannot read listing titles'
);

select * from finish();

rollback;
