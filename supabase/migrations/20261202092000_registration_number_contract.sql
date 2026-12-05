-- Day 1 (02 Dec 2026) - Malsha: registration number contract.
--
-- Contract (docs/day1/contracts.md):
--   * the student sets public.profiles.registration_no exactly once;
--   * the value is trimmed, upper-cased, 4-40 characters of A-Z, 0-9, / and -;
--   * it must be unique across all students;
--   * after it is set only an admin-side process may change it;
--   * it is never public: the profiles SELECT policy still exposes a profile
--     row to its owner only, and no listing view returns it.
--
-- The table already restricts direct updates to the full_name column
-- (grant update (full_name) ...), so this function is the only way a student
-- can write the column.

begin;

create or replace function public.set_my_registration_no(p_registration_no text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_value text := upper(btrim(coalesce(p_registration_no, '')));
begin
  if v_uid is null then
    raise exception 'You must be logged in to save a registration number'
      using errcode = '42501';
  end if;

  if v_value = ''
     or char_length(v_value) < 4
     or char_length(v_value) > 40
     or v_value !~ '^[A-Z0-9/-]+$' then
    raise exception 'Registration number must be 4-40 characters using letters, numbers, / or -'
      using errcode = '22023';
  end if;

  update public.profiles
  set registration_no = v_value
  where id = v_uid
    and registration_no is null;

  if not found then
    if exists (select 1 from public.profiles where id = v_uid) then
      raise exception 'Registration number is already set and can only be changed by an admin'
        using errcode = '42501';
    end if;

    raise exception 'Profile not found'
      using errcode = 'P0002';
  end if;

  return v_value;
exception
  when unique_violation then
    raise exception 'This registration number is already registered'
      using errcode = '23505';
end;
$$;

revoke all on function public.set_my_registration_no(text)
  from public, anon, authenticated;

grant execute on function public.set_my_registration_no(text)
  to authenticated;

commit;
