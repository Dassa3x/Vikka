-- Self-service edits for the user's private profile fields and a private avatar.
-- Existing rows and accounts remain valid; the application requires phone and
-- CINEC ID when a user next saves their profile.

begin;

alter table public.profiles
  add column if not exists avatar_path text;

comment on column public.profiles.avatar_path is
  'Private profile photo object path in the profile-photos bucket. Only the owner may read or replace it; signed URLs are short-lived.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-photos',
  'profile-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png']
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Avatar keys are flat under the authenticated owner's UUID and have a
-- server-generated UUID filename. Keep the bucket separate from listing
-- evidence/photos so the two policies cannot grant cross-purpose access.
drop policy if exists profile_photos_read_own on storage.objects;
create policy profile_photos_read_own
on storage.objects
for select
to authenticated
using (
  bucket_id = 'profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$'
);

drop policy if exists profile_photos_insert_own on storage.objects;
create policy profile_photos_insert_own
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$'
);

drop policy if exists profile_photos_delete_own on storage.objects;
create policy profile_photos_delete_own
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$'
);

-- Keep the older phone-only write path compatible with the new required-phone
-- contract: it may update a valid number, but may no longer clear it.
create or replace function public.set_my_contact_phone(p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_stored text;
begin
  if v_uid is null then
    raise exception 'You must be logged in to save a contact phone number'
      using errcode = '42501';
  end if;

  v_stored := public.normalize_sri_lankan_phone(p_phone);
  if v_stored is null then
    raise exception 'Enter a Sri Lankan phone number'
      using errcode = '22023';
  end if;

  update public.profiles
  set contact_phone = v_stored
  where id = v_uid;

  if not found then
    raise exception 'Profile not found'
      using errcode = 'P0002';
  end if;

  return v_stored;
end;
$$;

comment on function public.set_my_contact_phone(text) is
  'Updates the caller''s contact phone number in normalized +94 form. The required number cannot be cleared; direct client UPDATE remains forbidden.';

revoke all on function public.set_my_contact_phone(text)
  from public, anon, authenticated;

grant execute on function public.set_my_contact_phone(text)
  to authenticated;

-- All editable fields are saved together through one narrowly-scoped RPC.
-- Clients still have no direct UPDATE grant for phone, birth year, faculty,
-- CINEC ID, or avatar_path. registration_no and account roles are not touched.
create or replace function public.update_my_profile_details(
  p_full_name text,
  p_contact_phone text,
  p_birth_year integer,
  p_faculty_name text,
  p_cinec_id_number text,
  p_avatar_path text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_full_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  v_contact_phone text;
  v_faculty_name text := nullif(pg_catalog.btrim(coalesce(p_faculty_name, '')), '');
  v_cinec_id_number text := pg_catalog.btrim(coalesce(p_cinec_id_number, ''));
begin
  if v_uid is null then
    raise exception 'You must be logged in to update your profile'
      using errcode = '42501';
  end if;

  if pg_catalog.char_length(v_full_name) not between 2 and 100 then
    raise exception 'Full name must be between 2 and 100 characters'
      using errcode = '22023';
  end if;

  v_contact_phone := public.normalize_sri_lankan_phone(p_contact_phone);
  if v_contact_phone is null then
    raise exception 'Enter a Sri Lankan phone number'
      using errcode = '22023';
  end if;

  if p_birth_year is not null and (
    p_birth_year < 1900
    or p_birth_year > extract(year from current_date)::integer
  ) then
    raise exception 'Birth year must be between 1900 and the current year'
      using errcode = '22023';
  end if;

  if v_faculty_name is not null and pg_catalog.char_length(v_faculty_name) > 120 then
    raise exception 'Faculty name must be 120 characters or fewer'
      using errcode = '22023';
  end if;

  if pg_catalog.char_length(v_cinec_id_number) not between 1 and 80 then
    raise exception 'CINEC ID number must be between 1 and 80 characters'
      using errcode = '22023';
  end if;

  if p_avatar_path is not null then
    if cardinality(storage.foldername(p_avatar_path)) <> 1
       or (storage.foldername(p_avatar_path))[1] <> v_uid::text
       or storage.filename(p_avatar_path) !~ '^avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$'
       or not exists (
         select 1
         from storage.objects as object_row
         where object_row.bucket_id = 'profile-photos'
           and object_row.name = p_avatar_path
       ) then
      raise exception 'Profile photo path is not valid for this account'
        using errcode = '22023';
    end if;
  end if;

  update public.profiles
  set full_name = v_full_name,
      contact_phone = v_contact_phone,
      birth_year = p_birth_year,
      faculty_name = v_faculty_name,
      cinec_id_number = v_cinec_id_number,
      avatar_path = p_avatar_path
  where id = v_uid;

  if not found then
    raise exception 'Profile not found'
      using errcode = 'P0002';
  end if;
end;
$$;

comment on function public.update_my_profile_details(text, text, integer, text, text, text) is
  'Updates only the caller''s editable profile details. Phone and CINEC ID are required; birth year and faculty are optional. Registration number and account role are never modified.';

revoke all on function public.update_my_profile_details(text, text, integer, text, text, text)
  from public, anon, authenticated;

grant execute on function public.update_my_profile_details(text, text, integer, text, text, text)
  to authenticated;

commit;
