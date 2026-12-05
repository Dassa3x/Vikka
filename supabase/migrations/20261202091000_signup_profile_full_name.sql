-- Day 1 (02 Dec 2026) - Malsha: close the signup full-name gap.
--
-- Before this migration the signup trigger inserted public.profiles(id) only,
-- so the full name a student typed at signup lived in auth.users metadata and
-- the profiles table stayed empty. The trigger now copies it, and existing
-- profiles are backfilled once from the metadata that is already stored.

begin;

create or replace function public.handle_new_vikka_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
begin
  v_full_name := nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');

  if v_full_name is not null and char_length(v_full_name) > 100 then
    v_full_name := left(v_full_name, 100);
  end if;

  insert into public.profiles (id, full_name)
  values (new.id, v_full_name);

  insert into public.user_roles (user_id, role)
  values (new.id, 'buyer');

  return new;
end;
$$;

-- The function body changed, so the existing privileges are re-stated.
revoke all on function public.handle_new_vikka_user()
  from public, anon, authenticated;

-- One-time backfill for accounts created before this migration.
update public.profiles p
set full_name = left(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), 100)
from auth.users u
where u.id = p.id
  and p.full_name is null
  and nullif(btrim(u.raw_user_meta_data->>'full_name'), '') is not null;

commit;
