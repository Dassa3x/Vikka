-- Explicit replacement also handles hosted function formatting differences.
create or replace function public.guard_request_guarantee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_options text[]; v_type text;
begin
  if tg_op = 'UPDATE' then
    if new.selected_guarantee is distinct from old.selected_guarantee then
      raise exception 'The selected guarantee cannot be changed after submission' using errcode = '22023';
    end if;
    return new;
  end if;
  select guarantee_options, listing_type into v_options, v_type
    from public.listings where id = new.listing_id for share;
  if v_type = 'rent' then v_options := array['Temporary custody of CINEC Student ID until item return (where permitted)', 'Temporary custody of NIC until item return (where permitted)'] || coalesce(v_options, array[]::text[]); end if;
  new.selected_guarantee := nullif(btrim(new.selected_guarantee), '');
  if v_type = 'rent' and coalesce(cardinality(v_options), 0) > 0 then
    if new.selected_guarantee is null or not (new.selected_guarantee = any(v_options)) then
      raise exception 'Choose one of the guarantee options offered by the owner' using errcode = '22023';
    end if;
  elsif new.selected_guarantee is not null then
    raise exception 'This listing does not offer that guarantee option' using errcode = '22023';
  end if;
  new.listing_snapshot := coalesce(new.listing_snapshot, '{}'::jsonb)
    || jsonb_build_object('selected_guarantee', new.selected_guarantee);
  return new;
end; $$;
