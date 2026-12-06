begin;

-- Self-service profile edits keep private fields behind a caller-scoped RPC;
-- profile photos live in their own private bucket and owner-only storage path.
select plan(33);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('e7000000-0000-4000-8000-00000000000a', 'profile.edit.owner@example.test', now(), '{"full_name":"Legacy Profile Owner"}'::jsonb),
  ('e7000000-0000-4000-8000-00000000000b', 'profile.edit.other@example.test', now(), '{"full_name":"Other Profile"}'::jsonb);

update public.profiles set registration_no = 'TEST/PROFILE/EDIT/A'
where id = 'e7000000-0000-4000-8000-00000000000a';
update public.profiles set registration_no = 'TEST/PROFILE/EDIT/B', living_address = 'Private address for B'
where id = 'e7000000-0000-4000-8000-00000000000b';

insert into storage.objects (bucket_id, name, owner)
values (
  'profile-photos',
  'e7000000-0000-4000-8000-00000000000b/avatar-11111111-1111-4111-8111-111111111111.png',
  'e7000000-0000-4000-8000-00000000000b'
);

-- ===== Function, grants, and private bucket =====
select is(
  has_function_privilege('anon', 'public.update_my_profile_details(text, text, integer, text, text, text, text)', 'EXECUTE'),
  false,
  'Anonymous callers cannot update profile details'
);
select is(
  has_function_privilege('authenticated', 'public.update_my_profile_details(text, text, integer, text, text, text, text)', 'EXECUTE'),
  true,
  'Authenticated callers can use the profile update RPC'
);
select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'contact_phone', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'birth_year', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'faculty_name', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'cinec_id_number', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'living_address', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.profiles', 'avatar_path', 'UPDATE'),
  'No private profile field has a direct authenticated UPDATE grant'
);
select ok(
  (select not public
      and file_size_limit = 5242880
      and allowed_mime_types = array['image/jpeg', 'image/png']::text[]
   from storage.buckets where id = 'profile-photos'),
  'The profile photo bucket is private and limited to 5 MB JPG/PNG files'
);
select is(
  (select count(*)::integer from pg_catalog.pg_policies
   where schemaname = 'storage'
     and tablename = 'objects'
     and policyname in ('profile_photos_read_own', 'profile_photos_insert_own', 'profile_photos_delete_own')),
  3,
  'The avatar bucket has separate owner-scoped read, insert, and delete policies'
);
select is(
  (select coalesce(contact_phone, 'null') || '|' || coalesce(birth_year::text, 'null') || '|' ||
          coalesce(faculty_name, 'null') || '|' || coalesce(cinec_id_number, 'null') || '|' ||
          coalesce(living_address, 'null') || '|' || coalesce(avatar_path, 'null')
   from public.profiles where id = 'e7000000-0000-4000-8000-00000000000a'),
  'null|null|null|null|null|null',
  'Legacy accounts remain valid with editable details and avatar path empty'
);

-- ===== Caller A may update only their own profile through the RPC =====
select set_config('request.jwt.claims', '{"sub":"e7000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712 345 678', 2002, 'Faculty of Computing', 'CINEC-2026-001', 'No. 10, Galle Road, Matara', null)$sql$,
  'A member can save a valid profile with required phone and CINEC ID'
);
select is(
  (select full_name || '|' || contact_phone || '|' || birth_year::text || '|' || faculty_name || '|' || cinec_id_number || '|' || living_address
   from public.profiles where id = 'e7000000-0000-4000-8000-00000000000a'),
  'Nimal Perera|+94712345678|2002|Faculty of Computing|CINEC-2026-001|No. 10, Galle Road, Matara',
  'The RPC trims values and stores the phone in normalized +94 form'
);
select is(
  (select count(*)::integer from public.profiles where id = 'e7000000-0000-4000-8000-00000000000b'),
  0,
  'A member cannot read another account''s profile or residential address'
);
select is(
  (select registration_no from public.profiles where id = 'e7000000-0000-4000-8000-00000000000a'),
  'TEST/PROFILE/EDIT/A',
  'CINEC ID updates do not change the separate registration number'
);
select lives_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712345678', null, null, 'CINEC-2026-001', null, null)$sql$,
  'Birth year and faculty may be cleared because they are optional'
);
select is(
  (select coalesce(birth_year::text, 'null') || '|' || coalesce(faculty_name, 'null')
   from public.profiles where id = 'e7000000-0000-4000-8000-00000000000a'),
  'null|null',
  'Cleared optional fields are stored as null'
);
select throws_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '', null, null, 'CINEC-2026-001', null, null)$sql$,
  '22023', 'Enter a Sri Lankan phone number',
  'A blank phone number cannot be saved'
);
select throws_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', 'not a phone', null, null, 'CINEC-2026-001', null, null)$sql$,
  '22023', 'Enter a Sri Lankan phone number, for example 0712 345 678 or +94 71 234 5678',
  'An invalid phone number cannot be saved'
);
select throws_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712345678', null, null, '   ', null, null)$sql$,
  '22023', 'CINEC ID number must be between 1 and 80 characters',
  'A blank CINEC ID cannot be saved'
);
select throws_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712345678', (extract(year from current_date)::integer + 1), null, 'CINEC-2026-001', null, null)$sql$,
  '22023', 'Birth year must be between 1900 and the current year',
  'A future birth year cannot be saved'
);
select throws_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712345678', null, null, 'CINEC-2026-001', repeat('x', 301), null)$sql$,
  '22023', 'Living address must be 300 characters or fewer',
  'An overlong living address cannot be saved'
);
select throws_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712345678', null, null, 'CINEC-2026-001', null, 'e7000000-0000-4000-8000-00000000000b/avatar-11111111-1111-4111-8111-111111111111.png')$sql$,
  '22023', 'Profile photo path is not valid for this account',
  'The RPC refuses an avatar stored in another user''s folder'
);
select throws_ok(
  $sql$update public.profiles set contact_phone = '+94771234567' where id = 'e7000000-0000-4000-8000-00000000000a'$sql$,
  '42501', null,
  'A caller cannot directly update their phone number'
);
select throws_ok(
  $sql$update public.profiles set cinec_id_number = 'OTHER-ID' where id = 'e7000000-0000-4000-8000-00000000000a'$sql$,
  '42501', null,
  'A caller cannot directly update their CINEC ID'
);
select throws_ok(
  $sql$update public.profiles set avatar_path = 'e7000000-0000-4000-8000-00000000000a/avatar-11111111-1111-4111-8111-111111111111.png' where id = 'e7000000-0000-4000-8000-00000000000a'$sql$,
  '42501', null,
  'A caller cannot directly update their avatar path'
);

-- ===== Avatar object paths are owner-only and exactly one folder deep =====
select lives_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('profile-photos', 'e7000000-0000-4000-8000-00000000000a/avatar-22222222-2222-4222-8222-222222222222.jpg', 'e7000000-0000-4000-8000-00000000000a')$sql$,
  'A member can upload a UUID-named avatar to their own folder'
);
select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('profile-photos', 'e7000000-0000-4000-8000-00000000000a/not-an-avatar.jpg', 'e7000000-0000-4000-8000-00000000000a')$sql$,
  '42501', null,
  'Avatar uploads must use the UUID filename format'
);
select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('profile-photos', 'e7000000-0000-4000-8000-00000000000a/nested/avatar-33333333-3333-4333-8333-333333333333.png', 'e7000000-0000-4000-8000-00000000000a')$sql$,
  '42501', null,
  'Nested avatar object paths are refused'
);
select throws_ok(
  $sql$insert into storage.objects (bucket_id, name, owner)
       values ('profile-photos', 'e7000000-0000-4000-8000-00000000000b/avatar-44444444-4444-4444-8444-444444444444.jpg', 'e7000000-0000-4000-8000-00000000000a')$sql$,
  '42501', null,
  'A member cannot upload into another user''s avatar folder'
);
select is(
  (select count(*)::integer from storage.objects
   where bucket_id = 'profile-photos'
     and name = 'e7000000-0000-4000-8000-00000000000a/avatar-22222222-2222-4222-8222-222222222222.jpg'),
  1,
  'The owner can read their own profile photo object'
);
select is(
  (select count(*)::integer from storage.objects
   where bucket_id = 'profile-photos'
     and name = 'e7000000-0000-4000-8000-00000000000b/avatar-11111111-1111-4111-8111-111111111111.png'),
  0,
  'The owner cannot read another member''s profile photo object'
);
select lives_ok(
  $sql$select public.update_my_profile_details('Nimal Perera', '0712345678', null, null, 'CINEC-2026-001', null, 'e7000000-0000-4000-8000-00000000000a/avatar-22222222-2222-4222-8222-222222222222.jpg')$sql$,
  'The RPC accepts an existing avatar object in the caller''s own folder'
);
select is(
  (select avatar_path from public.profiles where id = 'e7000000-0000-4000-8000-00000000000a'),
  'e7000000-0000-4000-8000-00000000000a/avatar-22222222-2222-4222-8222-222222222222.jpg',
  'The profile references the owner''s uploaded photo'
);
select lives_ok(
  $sql$delete from storage.objects
       where bucket_id = 'profile-photos'
         and name = 'e7000000-0000-4000-8000-00000000000b/avatar-11111111-1111-4111-8111-111111111111.png'$sql$,
  'An owner-scoped delete cannot raise an error for another member''s photo'
);
select lives_ok(
  $sql$delete from storage.objects
       where bucket_id = 'profile-photos'
         and name = 'e7000000-0000-4000-8000-00000000000a/avatar-22222222-2222-4222-8222-222222222222.jpg'$sql$,
  'A member can delete their own old profile photo'
);

reset role;
select is(
  (select count(*)::integer from storage.objects
   where bucket_id = 'profile-photos'
     and name = 'e7000000-0000-4000-8000-00000000000b/avatar-11111111-1111-4111-8111-111111111111.png'),
  1,
  'The attempted delete did not remove another member''s photo'
);
select is(
  (select count(*)::integer from storage.objects
   where bucket_id = 'profile-photos'
     and name = 'e7000000-0000-4000-8000-00000000000a/avatar-22222222-2222-4222-8222-222222222222.jpg'),
  0,
  'The owner''s deleted avatar object is gone'
);

select * from finish();
rollback;
