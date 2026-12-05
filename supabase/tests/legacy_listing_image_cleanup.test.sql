begin;

-- Day 1 (03 Dec 2026) - review follow-up (PR #16): a photo row that breaks
-- the path rule, and an owner who no longer meets the student-eligibility
-- rule (migrations 20261203090000, 20261203091000, 20261203092000).
--
-- The review question: can such an owner delete the row and its Storage
-- object? The answer is no for both. The operator cleanup that replaces it
-- removes the row and never an object.

select plan(62);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('a8000000-0000-4000-8000-000000000001', 'legacy.noreg@student.cinec.edu', now(), '{"full_name":"Legacy No Number"}'::jsonb),
  ('a8000000-0000-4000-8000-000000000002', 'legacy.personal@gmail.com', now(), '{"full_name":"Legacy Personal"}'::jsonb),
  ('a8000000-0000-4000-8000-000000000003', 'legacy.unconfirmed@student.cinec.edu', null, '{"full_name":"Legacy Unconfirmed"}'::jsonb),
  ('a8000000-0000-4000-8000-000000000004', 'legacy.student@student.cinec.edu', now(), '{"full_name":"Legacy Student"}'::jsonb),
  ('a8000000-0000-4000-8000-000000000005', 'legacy.other@student.cinec.edu', now(), '{"full_name":"Legacy Other"}'::jsonb),
  ('a8000000-0000-4000-8000-000000000006', 'legacy.admin@local.test', now(), '{"full_name":"Legacy Admin"}'::jsonb);

-- A registration number for everyone except the "no number yet" student and
-- the staff admin, so that each account fails eligibility for one reason.
update public.profiles set registration_no = 'TEST/LEGACY/' || upper(right(id::text, 3))
where id in (
  'a8000000-0000-4000-8000-000000000002',
  'a8000000-0000-4000-8000-000000000003',
  'a8000000-0000-4000-8000-000000000004',
  'a8000000-0000-4000-8000-000000000005'
);

update public.user_roles set role = 'admin'
where user_id = 'a8000000-0000-4000-8000-000000000006';

insert into public.listings (id, seller_id, title, category_id, listing_type, price, location, condition, status)
values
  ('b8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001', 'No number, approved', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'approved'),
  ('b8000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002', 'Personal, draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'draft'),
  ('b8000000-0000-4000-8000-000000000003', 'a8000000-0000-4000-8000-000000000005', 'Other student, approved', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'approved'),
  ('b8000000-0000-4000-8000-000000000004', 'a8000000-0000-4000-8000-000000000003', 'Unconfirmed, pending', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'pending'),
  ('b8000000-0000-4000-8000-000000000005', 'a8000000-0000-4000-8000-000000000004', 'Student, approved', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'approved'),
  ('b8000000-0000-4000-8000-000000000006', 'a8000000-0000-4000-8000-000000000004', 'Student, second, approved', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'approved'),
  ('b8000000-0000-4000-8000-000000000007', 'a8000000-0000-4000-8000-000000000004', 'Student, draft', (select id from public.categories where slug = 'electronics'), 'sell', 100, 'Malabe', 'Good', 'draft');

-- Rows that predate the path rule, inserted the way they were before it:
-- with the path trigger off. storage_path is unique, so a key named by an
-- invalid row is never the key of a valid row.
alter table public.listing_images disable trigger listing_images_validate_path;

insert into public.listing_images (id, listing_id, storage_path, sort_order)
values
  -- another seller's folder
  ('c8000000-0000-4000-8000-000000000001', 'b8000000-0000-4000-8000-000000000001',
   'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg', 0),
  -- own listing folder, nested
  ('c8000000-0000-4000-8000-000000000002', 'b8000000-0000-4000-8000-000000000002',
   'a8000000-0000-4000-8000-000000000002/b8000000-0000-4000-8000-000000000002/sub/front.jpg', 0),
  -- valid: the other student's real photo
  ('c8000000-0000-4000-8000-000000000003', 'b8000000-0000-4000-8000-000000000003',
   'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/front.jpg', 0),
  -- own listing folder, three parts, file name ends with a space
  ('c8000000-0000-4000-8000-000000000004', 'b8000000-0000-4000-8000-000000000004',
   'a8000000-0000-4000-8000-000000000003/b8000000-0000-4000-8000-000000000004/front.jpg ', 0),
  -- the same seller, another listing's folder
  ('c8000000-0000-4000-8000-000000000005', 'b8000000-0000-4000-8000-000000000005',
   'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/orphan.jpg', 0),
  -- valid: the student's real photo of the second listing
  ('c8000000-0000-4000-8000-000000000006', 'b8000000-0000-4000-8000-000000000006',
   'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/front.jpg', 0),
  -- own listing folder, nested
  ('c8000000-0000-4000-8000-000000000007', 'b8000000-0000-4000-8000-000000000007',
   'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/sub/x.jpg', 0),
  -- valid
  ('c8000000-0000-4000-8000-000000000008', 'b8000000-0000-4000-8000-000000000007',
   'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/front.jpg', 1),
  -- own listing folder, three parts, file name ends with a space
  ('c8000000-0000-4000-8000-000000000009', 'b8000000-0000-4000-8000-000000000005',
   'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000005/front.jpg ', 1);

alter table public.listing_images enable trigger listing_images_validate_path;

-- Inserting a photo row returns an approved listing to pending. The state
-- this file is about is the older one: approved listings that already carry
-- an inert row.
update public.listings set status = 'approved'
where id in (
  'b8000000-0000-4000-8000-000000000001',
  'b8000000-0000-4000-8000-000000000003',
  'b8000000-0000-4000-8000-000000000005',
  'b8000000-0000-4000-8000-000000000006'
);

insert into storage.objects (bucket_id, name, owner)
values
  ('listing-review', 'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg', 'a8000000-0000-4000-8000-000000000005'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000002/b8000000-0000-4000-8000-000000000002/sub/front.jpg', 'a8000000-0000-4000-8000-000000000002'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000003/b8000000-0000-4000-8000-000000000004/front.jpg ', 'a8000000-0000-4000-8000-000000000003'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/orphan.jpg', 'a8000000-0000-4000-8000-000000000004'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/sub/x.jpg', 'a8000000-0000-4000-8000-000000000004'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/front.jpg', 'a8000000-0000-4000-8000-000000000005'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/front.jpg', 'a8000000-0000-4000-8000-000000000004'),
  ('listing-review', 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000005/front.jpg ', 'a8000000-0000-4000-8000-000000000004');

-- ===== Which folder does a key name? (as superuser) =====
select is(
  public.listing_image_object_scope(
    'a8000000-0000-4000-8000-000000000001',
    'b8000000-0000-4000-8000-000000000001',
    'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg'
  ),
  'other_seller',
  'A key in another seller''s folder is other_seller'
);

select is(
  public.listing_image_object_scope(
    'a8000000-0000-4000-8000-000000000004',
    'b8000000-0000-4000-8000-000000000005',
    'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/orphan.jpg'
  ),
  'other_listing',
  'A key in another listing''s folder of the same seller is other_listing'
);

select is(
  public.listing_image_object_scope(
    'a8000000-0000-4000-8000-000000000002',
    'b8000000-0000-4000-8000-000000000002',
    'a8000000-0000-4000-8000-000000000002/b8000000-0000-4000-8000-000000000002/sub/front.jpg'
  ),
  'own_listing',
  'A nested key in the listing''s own folder is own_listing'
);

select is(
  public.listing_image_object_scope(
    'a8000000-0000-4000-8000-000000000004',
    'b8000000-0000-4000-8000-000000000007',
    'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/front.jpg'
  ),
  'own_listing',
  'A valid key is own_listing as well'
);

select is(
  public.listing_image_object_scope(
    'a8000000-0000-4000-8000-000000000004',
    'b8000000-0000-4000-8000-000000000007',
    null
  ),
  'unknown',
  'A missing key is unknown'
);

-- ===== Privileges =====
select ok(
  has_function_privilege('anon', 'public.listing_image_object_scope(uuid,uuid,text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.listing_image_object_scope(uuid,uuid,text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.admin_listing_image_cleanup_candidates()', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.admin_listing_image_cleanup_candidates()', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.admin_remove_invalid_listing_image(uuid)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.admin_remove_invalid_listing_image(uuid)', 'EXECUTE') = false,
  'No client role can execute the cleanup functions'
);

select ok(
  (select prosecdef from pg_proc where oid = 'public.admin_listing_image_cleanup_candidates()'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'public.admin_remove_invalid_listing_image(uuid)'::regprocedure),
  'Both cleanup functions are security definer'
);

-- ===== An ineligible owner cannot delete the row =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$delete from public.listing_images where id = 'c8000000-0000-4000-8000-000000000001'$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can add or remove listing photos',
  'A student without a registration number cannot delete the invalid row'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$delete from public.listing_images where id = 'c8000000-0000-4000-8000-000000000002'$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can add or remove listing photos',
  'A personal address cannot delete the invalid row'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$delete from public.listing_images where id = 'c8000000-0000-4000-8000-000000000004'$sql$,
  '42501',
  'Only accounts with a confirmed student.cinec.edu email and a saved registration number can add or remove listing photos',
  'An unconfirmed address cannot delete the invalid row'
);

-- The row belongs to another user's listing: no policy matches it, so the
-- statement deletes nothing and the trigger never runs.
reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  affected integer;
begin
  delete from public.listing_images where id = 'c8000000-0000-4000-8000-000000000001';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'Another user cannot delete the row either (0 rows deleted)'
);

reset role;

select is(
  (select count(*)::int from public.listing_images),
  9,
  'Every row is still in place after the refused deletes'
);

-- ===== An ineligible owner cannot delete the Storage object =====
-- A delete that no policy allows simply matches no row.
reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'The object in another seller''s folder cannot be deleted (0 rows deleted)'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000002/b8000000-0000-4000-8000-000000000002/sub/front.jpg';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'A nested object in the own listing folder cannot be deleted (0 rows deleted)'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000003/b8000000-0000-4000-8000-000000000004/front.jpg ';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'An object of three parts in the own listing folder is refused by eligibility alone (0 rows deleted)'
);

-- The eligible student: the key shape and the owner still decide.
reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/sub/x.jpg';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'Even an eligible owner cannot delete a nested object (0 rows deleted)'
);

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'An eligible owner cannot delete an object in another seller''s folder (0 rows deleted)'
);

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000005/front.jpg ';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  1,
  'An eligible owner can delete an object of three parts in their own listing folder'
);

reset role;

select is(
  (select count(*)::int from storage.objects),
  7,
  'No object was deleted by an ineligible owner'
);

-- ===== No client role can run the cleanup =====
reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_listing_image_cleanup_candidates()$sql$,
  '42501',
  'permission denied for function admin_listing_image_cleanup_candidates',
  'An app admin cannot list the cleanup candidates'
);

select throws_ok(
  $sql$select public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'permission denied for function admin_remove_invalid_listing_image',
  'An app admin cannot remove an invalid row'
);

-- The app admin has no delete policy on the table either.
do $$
declare
  affected integer;
begin
  delete from public.listing_images where id = 'c8000000-0000-4000-8000-000000000001';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'An app admin cannot delete the row through the table either (0 rows deleted)'
);

do $$
declare
  affected integer;
begin
  delete from storage.objects
  where name = 'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg';
  get diagnostics affected = row_count;
  perform set_config('vikka.test_rows', affected::text, true);
end;
$$;

select is(
  current_setting('vikka.test_rows')::int,
  0,
  'An app admin cannot delete another seller''s object either (0 rows deleted)'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'permission denied for function admin_remove_invalid_listing_image',
  'An eligible student cannot remove an invalid row'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'permission denied for function admin_remove_invalid_listing_image',
  'A guest cannot remove an invalid row'
);

-- Second layer: even with EXECUTE granted, a client role is refused inside.
reset role;

grant execute on function public.admin_remove_invalid_listing_image(uuid) to authenticated;

select set_config('request.jwt.claims', '{"sub":"a8000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'Only a project operator can remove an invalid listing photo row',
  'With EXECUTE granted, a client role is still refused by the function'
);

reset role;

revoke execute on function public.admin_remove_invalid_listing_image(uuid) from authenticated;

select ok(
  has_function_privilege('authenticated', 'public.admin_remove_invalid_listing_image(uuid)', 'EXECUTE') = false,
  'The temporary grant is gone again'
);

-- ===== The operator cleanup (SQL editor: no JWT claims) =====
reset role;
select set_config('request.jwt.claims', '', true);

select is(
  (select count(*)::int from public.admin_listing_image_cleanup_candidates()),
  6,
  'The operator sees the six rows whose path does not match their listing'
);

select is(
  (select object_scope from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000001'),
  'other_seller',
  'The row that names another seller''s folder is other_seller'
);

select is(
  (select object_scope from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000002'),
  'own_listing',
  'The nested key of the personal account is own_listing'
);

select is(
  (select object_scope from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000004'),
  'own_listing',
  'The key with a trailing space is own_listing'
);

select is(
  (select object_scope from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000005'),
  'other_listing',
  'The key in another listing''s folder is other_listing'
);

select is(
  (select object_scope from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000007'),
  'own_listing',
  'The second nested key is own_listing'
);

select is(
  (select object_scope from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000009'),
  'own_listing',
  'The second key with a trailing space is own_listing'
);

select is(
  (select seller_id from public.admin_listing_image_cleanup_candidates()
   where image_id = 'c8000000-0000-4000-8000-000000000001'),
  'a8000000-0000-4000-8000-000000000001'::uuid,
  'The seller is the owner of the listing, not the folder named in the key'
);

select is(
  (select count(*)::int from public.admin_listing_image_cleanup_candidates()
   where image_id in (
     'c8000000-0000-4000-8000-000000000003',
     'c8000000-0000-4000-8000-000000000006',
     'c8000000-0000-4000-8000-000000000008'
   )),
  0,
  'Valid photo rows are not candidates'
);

select throws_ok(
  $sql$select public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000008')$sql$,
  '22023',
  'Only a photo row whose path does not match its listing can be removed this way',
  'The cleanup refuses a valid photo row'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000008'),
  1,
  'The valid photo row is still there'
);

select throws_ok(
  $sql$select public.admin_remove_invalid_listing_image('00000000-0000-4000-0000-000000000000')$sql$,
  'P0002',
  'Photo row not found',
  'An unknown image id is refused'
);

-- Another seller's folder: the row goes, the object stays.
select is(
  public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000001'),
  '{"image_id": "c8000000-0000-4000-8000-000000000001",
    "listing_id": "b8000000-0000-4000-8000-000000000001",
    "seller_id": "a8000000-0000-4000-8000-000000000001",
    "storage_path": "a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg",
    "object_scope": "other_seller",
    "storage_object_deleted": false,
    "listing_status_before": "approved",
    "listing_status_after": "pending"}'::jsonb,
  'The operator removes the row and reports that the object was kept'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000001'),
  0,
  'The invalid row is gone'
);

select is(
  (select status from public.listings where id = 'b8000000-0000-4000-8000-000000000001'),
  'pending',
  'The approved listing returned to pending, as for every photo change'
);

select is(
  (select count(*)::int from storage.objects
   where name = 'a8000000-0000-4000-8000-000000000005/b8000000-0000-4000-8000-000000000003/orphan.jpg'),
  1,
  'The object in the other seller''s folder was not touched'
);

select is(
  (select status from public.listings where id = 'b8000000-0000-4000-8000-000000000003'),
  'approved',
  'The other seller''s listing is untouched'
);

-- Another listing's folder of the same seller.
select is(
  public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000005'),
  '{"image_id": "c8000000-0000-4000-8000-000000000005",
    "listing_id": "b8000000-0000-4000-8000-000000000005",
    "seller_id": "a8000000-0000-4000-8000-000000000004",
    "storage_path": "a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/orphan.jpg",
    "object_scope": "other_listing",
    "storage_object_deleted": false,
    "listing_status_before": "approved",
    "listing_status_after": "pending"}'::jsonb,
  'A key in another listing''s folder is reported as other_listing'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000005'),
  0,
  'The row of the other listing''s key is gone'
);

select is(
  (select count(*)::int from storage.objects
   where name = 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000006/orphan.jpg'),
  1,
  'The object in the other listing''s folder was not touched'
);

select is(
  (select status from public.listings where id = 'b8000000-0000-4000-8000-000000000006'),
  'approved',
  'The listing that owns the folder is still approved'
);

-- Own listing folder, nested key, draft listing.
select is(
  public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000002'),
  '{"image_id": "c8000000-0000-4000-8000-000000000002",
    "listing_id": "b8000000-0000-4000-8000-000000000002",
    "seller_id": "a8000000-0000-4000-8000-000000000002",
    "storage_path": "a8000000-0000-4000-8000-000000000002/b8000000-0000-4000-8000-000000000002/sub/front.jpg",
    "object_scope": "own_listing",
    "storage_object_deleted": false,
    "listing_status_before": "draft",
    "listing_status_after": "draft"}'::jsonb,
  'A nested key in the own listing folder is reported as own_listing'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000002'),
  0,
  'The nested row is gone'
);

select is(
  (select count(*)::int from storage.objects
   where name = 'a8000000-0000-4000-8000-000000000002/b8000000-0000-4000-8000-000000000002/sub/front.jpg'),
  1,
  'The nested object of the seller was not touched'
);

-- Own listing folder, key of three parts, pending listing.
select is(
  public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000004'),
  '{"image_id": "c8000000-0000-4000-8000-000000000004",
    "listing_id": "b8000000-0000-4000-8000-000000000004",
    "seller_id": "a8000000-0000-4000-8000-000000000003",
    "storage_path": "a8000000-0000-4000-8000-000000000003/b8000000-0000-4000-8000-000000000004/front.jpg ",
    "object_scope": "own_listing",
    "storage_object_deleted": false,
    "listing_status_before": "pending",
    "listing_status_after": "pending"}'::jsonb,
  'A key of three parts in the own listing folder is reported as own_listing'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000004'),
  0,
  'The row with the trailing space is gone'
);

select is(
  (select count(*)::int from storage.objects
   where name = 'a8000000-0000-4000-8000-000000000003/b8000000-0000-4000-8000-000000000004/front.jpg '),
  1,
  'The object with the trailing space was not touched'
);

-- Own listing folder, nested key, draft listing with a valid row as well.
select is(
  public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000007'),
  '{"image_id": "c8000000-0000-4000-8000-000000000007",
    "listing_id": "b8000000-0000-4000-8000-000000000007",
    "seller_id": "a8000000-0000-4000-8000-000000000004",
    "storage_path": "a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/sub/x.jpg",
    "object_scope": "own_listing",
    "storage_object_deleted": false,
    "listing_status_before": "draft",
    "listing_status_after": "draft"}'::jsonb,
  'The cleanup reports the second nested key as own_listing'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000007'),
  0,
  'The second nested row is gone'
);

select is(
  (select count(*)::int from storage.objects
   where name = 'a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000007/sub/x.jpg'),
  1,
  'The second nested object was not touched'
);

-- The row whose object the eligible owner had already deleted.
select is(
  public.admin_remove_invalid_listing_image('c8000000-0000-4000-8000-000000000009'),
  '{"image_id": "c8000000-0000-4000-8000-000000000009",
    "listing_id": "b8000000-0000-4000-8000-000000000005",
    "seller_id": "a8000000-0000-4000-8000-000000000004",
    "storage_path": "a8000000-0000-4000-8000-000000000004/b8000000-0000-4000-8000-000000000005/front.jpg ",
    "object_scope": "own_listing",
    "storage_object_deleted": false,
    "listing_status_before": "pending",
    "listing_status_after": "pending"}'::jsonb,
  'A row whose object is already gone is removed the same way'
);

select is(
  (select count(*)::int from public.listing_images where id = 'c8000000-0000-4000-8000-000000000009'),
  0,
  'The last invalid row is gone'
);

-- ===== What is left =====
select is(
  (select count(*)::int from public.listing_images where id in (
     'c8000000-0000-4000-8000-000000000003',
     'c8000000-0000-4000-8000-000000000006',
     'c8000000-0000-4000-8000-000000000008'
   )),
  3,
  'The three valid photo rows are still there'
);

select is(
  (select count(*)::int from storage.objects),
  7,
  'The cleanup deleted no Storage object: seven of the original eight remain'
);

select is(
  (select count(*)::int from public.admin_listing_image_cleanup_candidates()),
  0,
  'No invalid row is left'
);

select * from finish();

rollback;
