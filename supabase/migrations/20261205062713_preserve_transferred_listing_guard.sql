-- Preserve the terminal status introduced by 20261203111000 while adding
-- guarantee_options_explicit to the owner-edit/review comparison in the
-- preceding owner-selectable guarantee migration.
create or replace function public.listings_enforce_owner_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_content_changed boolean;
begin
  if coalesce((select auth.role()), '') not in ('anon', 'authenticated') then
    return new;
  end if;

  if v_uid is null then
    raise exception 'You must be logged in to change a listing'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.seller_id <> v_uid then
      raise exception 'You can only create listings for yourself'
        using errcode = '42501';
    end if;
    if new.status not in ('draft', 'pending') then
      raise exception 'A new listing starts as a draft or as pending review'
        using errcode = '42501';
    end if;
    new.deactivated_at := null;
    return new;
  end if;

  if new.seller_id <> old.seller_id then
    raise exception 'The owner of a listing cannot be changed'
      using errcode = '42501';
  end if;
  if new.seller_id <> v_uid then
    return new;
  end if;

  if old.status = 'transferred' then
    raise exception 'This listing was transferred after a completed request and can no longer be changed'
      using errcode = '22023';
  end if;
  if new.status = 'rejected' and old.status <> 'rejected' then
    raise exception 'Only admins can reject listings'
      using errcode = '42501';
  end if;

  v_content_changed :=
    new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.category_id is distinct from old.category_id
    or new.listing_type is distinct from old.listing_type
    or new.price is distinct from old.price
    or new.price_period is distinct from old.price_period
    or new.location is distinct from old.location
    or new.condition is distinct from old.condition
    or new.guarantee_options is distinct from old.guarantee_options
    or new.guarantee_options_explicit is distinct from old.guarantee_options_explicit;

  if new.status = 'approved' then
    if old.status <> 'approved' then
      raise exception 'Only admins can approve listings'
        using errcode = '42501';
    end if;
    if v_content_changed then
      new.status := 'pending';
    end if;
  end if;

  if not (
    (old.status = 'draft' and new.status in ('draft', 'pending'))
    or (old.status = 'pending' and new.status in ('pending', 'draft'))
    or (old.status = 'rejected' and new.status in ('rejected', 'draft', 'pending'))
    or (old.status = 'approved' and new.status in ('approved', 'pending', 'deactivated'))
    or (old.status = 'deactivated' and new.status in ('deactivated', 'pending'))
    -- The completed-item trigger system transition; client roles cannot set
    -- this state through the listing RLS policy.
    or (old.status in ('approved', 'deactivated') and new.status = 'transferred')
  ) then
    raise exception 'A listing cannot move from % to %', old.status, new.status
      using errcode = '42501';
  end if;

  if new.status = 'deactivated' and old.status <> 'deactivated' then
    new.deactivated_at := now();
  elsif new.status not in ('deactivated', 'transferred') then
    new.deactivated_at := null;
  end if;

  return new;
end;
$$;

revoke all on function public.listings_enforce_owner_rules()
  from public, anon, authenticated;
