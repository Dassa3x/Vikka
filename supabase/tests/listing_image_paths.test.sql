begin;

-- Day 1 (03 Dec 2026) - Malsha + Dulakmi: a photo path must name the seller
-- and the listing the row belongs to (migration 20261203090000).

select plan(34);

-- ===== Fixture (as superuser) =====
-- Confirmed students with a registration number, so the student-eligibility
-- rule (20261203091000) is never the reason for a refusal in this file.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a6000000-0000-4000-8000-00000000000a', 'path.seller.a@student.cinec.edu', now(), '{"full_name":"Path Seller A"}'::jsonb),
  ('a6000000-0000-4000-8000-00000000000b', 'path.seller.b@student.cinec.edu', now(), '{"full_name":"Path Seller B"}'::jsonb);

update public.profiles set registration_no = 'TEST/PATH/A'
where id = 'a6000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/PATH/B'
where id = 'a6000000-0000-4000-8000-00000000000b';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, location, condition, status)
values
  ('b6000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-00000000000a', 'A first', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'draft'),
  ('b6000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-00000000000a', 'A second', (select id from public.categories where slug = 'electronics'), 'sell', 200, 'Malabe', 'Good', 'draft'),
  ('b6000000-0000-4000-8000-000000000003', 'a6000000-0000-4000-8000-00000000000b', 'B first', (select id from public.categories where slug = 'electronics'), 'sell', 300, 'Malabe', 'Good', 'draft');

-- ===== The pure rule (as superuser) =====
select is(
  public.is_listing_image_path(
    'a6000000-0000-4000-8000-00000000000a',
    'b6000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg'
  ),
  true,
  'sellerId/listingId/fileName is a valid path'
);

select is(
  public.is_listing_image_path(
    'a6000000-0000-4000-8000-00000000000a',
    'b6000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/1730000000000-1-my photo (1).PNG'
  ),
  true,
  'A plain file name with spaces and brackets is accepted'
);

select is(
  public.is_listing_image_path(
    'a6000000-0000-4000-8000-00000000000a',
    'b6000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000001/front.jpg'
  ),
  false,
  'Another seller id is not a valid path'
);

select is(
  public.is_listing_image_path(
    'a6000000-0000-4000-8000-00000000000a',
    'b6000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000002/front.jpg'
  ),
  false,
  'Another listing id is not a valid path'
);

select ok(
  (select bool_and(public.is_listing_image_path(
     'a6000000-0000-4000-8000-00000000000a'::uuid,
     'b6000000-0000-4000-8000-000000000001'::uuid,
     bad
   ) is false)
   from unnest(array[
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/sub/front.jpg',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg/',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/..',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/.',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001',
     'a6000000-0000-4000-8000-00000000000a//front.jpg',
     '/b6000000-0000-4000-8000-000000000001/front.jpg',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg?token=1',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg#x',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/..%2ffront.jpg',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front' || chr(92) || '.jpg',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/ front.jpg',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg ',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/' || chr(10) || 'front.jpg',
     'A6000000-0000-4000-8000-00000000000A/B6000000-0000-4000-8000-000000000001/front.jpg',
     'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/' || repeat('x', 256) || '.jpg',
     'b6000000-0000-4000-8000-000000000001/a6000000-0000-4000-8000-00000000000a/front.jpg'
   ]) as v(bad)),
  'Nested folders, traversal, URL characters, control characters, whitespace and over-long names are all invalid'
);

select is(
  public.listing_image_path_matches_listing(
    'b6000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg'
  ),
  true,
  'The path matches the real seller of the listing'
);

select is(
  public.listing_image_path_matches_listing(
    'b6000000-0000-4000-8000-000000000003',
    'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000003/front.jpg'
  ),
  false,
  'A path that names another seller does not match the listing'
);

select is(
  public.listing_image_path_matches_listing(
    'b6000000-0000-4000-8000-000000000001',
    'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000002/front.jpg'
  ),
  false,
  'A path that names another listing does not match the listing'
);

-- ===== Privileges =====
select ok(
  has_function_privilege('anon', 'public.is_listing_image_path(uuid,uuid,text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.is_listing_image_file_name(text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.listing_image_path_matches_listing(uuid,text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.listing_image_path_matches_listing(uuid,text)', 'EXECUTE') = false,
  'Clients cannot call the path helpers directly'
);

select ok(
  exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.listing_images'::regclass
      and tgname = 'listing_images_validate_path'
  ),
  'The path trigger is attached to listing_images'
);

-- ===== Seller A: valid, foreign and malformed paths =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a6000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b6000000-0000-4000-8000-000000000001',
               'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/front.jpg', 0)$sql$,
  'A seller can attach a photo path of their own listing'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b6000000-0000-4000-8000-000000000001',
               'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000003/front.jpg', 1)$sql$,
  '23514',
  'Photo path must be sellerId/listingId/fileName for the listing it belongs to',
  'A seller cannot attach a path that points into another seller''s folder'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b6000000-0000-4000-8000-000000000001',
               'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000002/front.jpg', 1)$sql$,
  '23514',
  'Photo path must be sellerId/listingId/fileName for the listing it belongs to',
  'A seller cannot attach a path that belongs to another listing'
);

select lives_ok(
  $sql$do $$
      declare
        bad text;
        a text := 'a6000000-0000-4000-8000-00000000000a';
        l text := 'b6000000-0000-4000-8000-000000000001';
      begin
        foreach bad in array array[
          a || '/' || l || '/sub/front.jpg',
          a || '/' || l || '/',
          a || '/' || l || '/..',
          a || '/' || l,
          a || '//front.jpg',
          a || '/' || l || '/front.jpg?token=1',
          a || '/' || l || '/front' || chr(92) || '.jpg',
          a || '/' || l || '/ front.jpg',
          a || '/' || l || '/' || chr(10) || 'front.jpg'
        ] loop
          begin
            insert into public.listing_images (listing_id, storage_path, sort_order)
            values (l::uuid, bad, 1);
            raise exception 'accepted a malformed path: %', bad;
          exception
            when check_violation then null;
          end;
        end loop;
      end;
      $$;$sql$,
  'Every malformed path is rejected by the trigger'
);

select throws_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b6000000-0000-4000-8000-000000000001', null, 1)$sql$,
  '23502',
  'A photo needs a listing and a storage path',
  'A missing path is rejected'
);

-- Clients may insert and delete photo rows but never update them.
select throws_ok(
  $sql$update public.listing_images
       set storage_path = 'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/second.jpg'
       where listing_id = 'b6000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'A client cannot update a photo row at all'
);

-- Every update path that does exist (the service role, a future admin tool)
-- goes through the same trigger.
reset role;

select throws_ok(
  $sql$update public.listing_images
       set storage_path = 'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000003/front.jpg'
       where listing_id = 'b6000000-0000-4000-8000-000000000001'$sql$,
  '23514',
  'Photo path must be sellerId/listingId/fileName for the listing it belongs to',
  'An update cannot move a photo row to another seller''s path'
);

select throws_ok(
  $sql$update public.listing_images
       set listing_id = 'b6000000-0000-4000-8000-000000000002'
       where listing_id = 'b6000000-0000-4000-8000-000000000001'$sql$,
  '23514',
  'Photo path must be sellerId/listingId/fileName for the listing it belongs to',
  'An update cannot move a photo row to a listing the path does not name'
);

select lives_ok(
  $sql$update public.listing_images
       set storage_path = 'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/second.jpg'
       where listing_id = 'b6000000-0000-4000-8000-000000000001'$sql$,
  'An update to another valid path of the same listing is accepted'
);

select set_config('request.jwt.claims', '{"sub":"a6000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listing_images where listing_id = 'b6000000-0000-4000-8000-000000000001'),
  1,
  'None of the refused paths left a row behind'
);

select is(
  (select storage_path from public.listing_images where listing_id = 'b6000000-0000-4000-8000-000000000001'),
  'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/second.jpg',
  'The row holds the corrected path'
);

-- ===== Storage keys have the same shape =====
select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/second.jpg',
               'a6000000-0000-4000-8000-00000000000a')$sql$,
  'A seller can upload to sellerId/listingId/fileName of their own listing'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/nested/second.jpg',
               'a6000000-0000-4000-8000-00000000000a')$sql$,
  '42501',
  'A nested object key is refused'
);

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/..',
               'a6000000-0000-4000-8000-00000000000a')$sql$,
  '42501',
  'A traversal object key is refused'
);

-- ===== Seller B =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a6000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('listing-review',
               'a6000000-0000-4000-8000-00000000000a/b6000000-0000-4000-8000-000000000001/second.jpg',
               'a6000000-0000-4000-8000-00000000000b')$sql$,
  '42501',
  'Another seller cannot upload into this listing folder'
);

select lives_ok(
  $sql$insert into public.listing_images (listing_id, storage_path, sort_order)
       values ('b6000000-0000-4000-8000-000000000003',
               'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000003/front.jpg', 0)$sql$,
  'Seller B can attach a photo path of their own listing'
);

select throws_ok(
  $sql$update public.listing_images
       set storage_path = 'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000003/hijack.jpg'
       where listing_id = 'b6000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'Seller B cannot update the photo row of a listing they do not own'
);

reset role;

select is(
  (select count(*)::int from public.listing_images where listing_id = 'b6000000-0000-4000-8000-000000000001'),
  1,
  'Seller A''s photo row is unchanged'
);

-- ===== A legacy row that breaks the rule stays in place and is not valid =====
reset role;

alter table public.listing_images disable trigger listing_images_validate_path;

insert into public.listing_images (listing_id, storage_path, sort_order)
values ('b6000000-0000-4000-8000-000000000002',
        'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000003/legacy.jpg', 0);

alter table public.listing_images enable trigger listing_images_validate_path;

select is(
  public.listing_image_path_matches_listing(
    'b6000000-0000-4000-8000-000000000002',
    'a6000000-0000-4000-8000-00000000000b/b6000000-0000-4000-8000-000000000003/legacy.jpg'
  ),
  false,
  'A legacy row with a foreign path does not match its listing'
);

select set_config('request.jwt.claims', '{"sub":"a6000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listing_images where listing_id = 'b6000000-0000-4000-8000-000000000002'),
  1,
  'The legacy row is not deleted; the owner can still see it'
);

select is(
  (select count(*)::int from public.listings where id = 'b6000000-0000-4000-8000-000000000002'),
  1,
  'The listing of the legacy row is untouched'
);

select lives_ok(
  $sql$delete from public.listing_images where listing_id = 'b6000000-0000-4000-8000-000000000002'$sql$,
  'The owner can remove the legacy row through the normal delete path'
);

select is(
  (select count(*)::int from public.listing_images where listing_id = 'b6000000-0000-4000-8000-000000000002'),
  0,
  'The legacy row is gone after the owner deletes it'
);

reset role;

select is(
  (select count(*)::int from public.listing_images where listing_id in (
     'b6000000-0000-4000-8000-000000000001', 'b6000000-0000-4000-8000-000000000003'
   )),
  2,
  'The valid photo rows are still there'
);

select * from finish();

rollback;
