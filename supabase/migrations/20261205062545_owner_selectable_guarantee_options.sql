-- NIC/CINEC choices remain preselected suggestions, but owners may choose
-- either, both, or neither. Older listings keep their former implicit defaults until their owner
-- explicitly saves a guarantee list; existing listing rows are not rewritten.
begin;

alter table public.listings
  add column if not exists guarantee_options_explicit boolean not null default false;

alter table public.listings
  drop constraint if exists listings_guarantee_options_rules;
alter table public.listings
  add constraint listings_guarantee_options_rules check (
    cardinality(guarantee_options) <= 7
    and cardinality(array_remove(array_remove(guarantee_options, 'Temporary custody of CINEC Student ID until item return (where permitted)'), 'Temporary custody of NIC until item return (where permitted)')) <= 5
    and array_position(guarantee_options, null) is null
    and array_position(guarantee_options, '') is null
  );

comment on column public.listings.guarantee_options is
  'Owner-selected handover guarantee options (up to 7 total: two prefilled suggestions plus up to five custom options). May be empty.';
comment on column public.listings.guarantee_options_explicit is
  'False preserves the legacy implicit NIC/CINEC defaults. True means guarantee_options is exactly the owner-selected list, including an intentionally empty list.';

-- Keep the browse RPC shape stable. Legacy rows still show the two defaults;
-- newly saved listings return exactly the options the owner kept.
create or replace function public.browse_listings(
  p_search text default null,
  p_type text default null,
  p_category_id bigint default null,
  p_min_price numeric default null,
  p_max_price numeric default null,
  p_conditions text[] default null,
  p_sort text default 'newest',
  p_limit integer default 12,
  p_offset integer default 0
)
returns table (
  id uuid,
  seller_id uuid,
  title text,
  description text,
  category_id bigint,
  listing_type text,
  price numeric,
  price_period text,
  location text,
  condition text,
  status text,
  guarantee_options text[],
  created_at timestamptz,
  updated_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_sort text := coalesce(nullif(btrim(coalesce(p_sort, '')), ''), 'newest');
  v_limit integer := greatest(1, least(coalesce(p_limit, 12), 60));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_conditions text[];
begin
  if v_sort not in ('newest', 'oldest', 'price_asc', 'price_desc', 'title') then
    raise exception 'Unknown sort order: %', v_sort using errcode = '22023';
  end if;
  if p_min_price is not null and p_min_price < 0 then
    raise exception 'The minimum price cannot be negative' using errcode = '22023';
  end if;
  if p_max_price is not null and p_min_price is not null and p_max_price < p_min_price then
    raise exception 'The maximum price cannot be below the minimum price' using errcode = '22023';
  end if;

  if p_conditions is not null then
    select array_agg(value) into v_conditions
    from unnest(p_conditions) as value
    where value is not null and btrim(value) <> '';
    if v_conditions is null then v_conditions := array[]::text[]; end if;
  end if;

  return query
  select
    l.id,
    l.seller_id,
    l.title,
    l.description,
    l.category_id,
    l.listing_type,
    l.price,
    l.price_period,
    l.location,
    l.condition,
    l.status,
    case
      when l.listing_type = 'rent' and not l.guarantee_options_explicit then
        array['Temporary custody of CINEC Student ID until item return (where permitted)', 'Temporary custody of NIC until item return (where permitted)']::text[] || coalesce(l.guarantee_options, array[]::text[])
      else l.guarantee_options
    end,
    l.created_at,
    l.updated_at,
    count(*) over() as total_count
  from public.listings l
  left join public.categories c on c.id = l.category_id
  where l.status = 'approved'
    and (p_type is null or p_type = 'all' or l.listing_type = p_type)
    and (p_category_id is null or l.category_id = p_category_id)
    and (p_min_price is null or (l.price is not null and l.price >= p_min_price))
    and (p_max_price is null or (l.price is not null and l.price <= p_max_price))
    and (v_conditions is null or cardinality(v_conditions) = 0 or l.condition = any(v_conditions))
    and (
      v_search is null
      or not exists (
        select 1
        from unnest(regexp_split_to_array(lower(v_search), '\s+')) as word
        where word <> ''
          and position(word in lower(l.title || ' ' || coalesce(l.description, '') || ' ' || l.location || ' ' || coalesce(c.name, ''))) = 0
      )
    )
  order by
    case when v_sort = 'oldest' then l.created_at end asc,
    case when v_sort = 'price_asc' then l.price end asc nulls last,
    case when v_sort = 'price_desc' then l.price end desc nulls last,
    case when v_sort = 'title' then l.title end asc,
    case when v_sort in ('newest', 'price_asc', 'price_desc') then l.created_at end desc,
    case when v_sort in ('oldest', 'title') then l.created_at end asc,
    l.id
  limit v_limit offset v_offset;
end;
$$;

-- Changing the effective choice set on a published legacy listing must return
-- it to admin review even when the stored text[] itself remains empty.
create or replace function public.listings_enforce_owner_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_content_changed boolean;
begin
  if coalesce((select auth.role()),'') not in ('anon','authenticated') then return new; end if;
  if v_uid is null then raise exception 'You must be logged in to change a listing' using errcode='42501'; end if;
  if tg_op='INSERT' then
    if new.seller_id<>v_uid then raise exception 'You can only create listings for yourself' using errcode='42501'; end if;
    if new.status not in ('draft','pending') then raise exception 'A new listing starts as a draft or as pending review' using errcode='42501'; end if;
    new.deactivated_at:=null; return new;
  end if;
  if new.seller_id<>old.seller_id then raise exception 'The owner of a listing cannot be changed' using errcode='42501'; end if;
  if new.seller_id<>v_uid then return new; end if;
  if new.status='rejected' and old.status<>'rejected' then raise exception 'Only admins can reject listings' using errcode='42501'; end if;
  v_content_changed:=new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.category_id is distinct from old.category_id
    or new.listing_type is distinct from old.listing_type
    or new.price is distinct from old.price
    or new.price_period is distinct from old.price_period
    or new.location is distinct from old.location
    or new.condition is distinct from old.condition
    or new.guarantee_options is distinct from old.guarantee_options
    or new.guarantee_options_explicit is distinct from old.guarantee_options_explicit;
  if new.status='approved' then
    if old.status<>'approved' then raise exception 'Only admins can approve listings' using errcode='42501'; end if;
    if v_content_changed then new.status:='pending'; end if;
  end if;
  if not ((old.status='draft' and new.status in ('draft','pending'))
    or (old.status='pending' and new.status in ('pending','draft'))
    or (old.status='rejected' and new.status in ('rejected','draft','pending'))
    or (old.status='approved' and new.status in ('approved','pending','deactivated'))
    or (old.status='deactivated' and new.status in ('deactivated','pending'))) then
    raise exception 'A listing cannot move from % to %',old.status,new.status using errcode='42501';
  end if;
  if new.status='deactivated' and old.status<>'deactivated' then new.deactivated_at:=now();
  elsif new.status<>'deactivated' then new.deactivated_at:=null; end if;
  return new;
end; $$;
revoke all on function public.listings_enforce_owner_rules() from public, anon, authenticated;

create or replace function public.guard_request_guarantee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_options text[]; v_type text; v_explicit boolean;
begin
  if tg_op = 'UPDATE' then
    if new.selected_guarantee is distinct from old.selected_guarantee then
      raise exception 'The selected guarantee cannot be changed after submission' using errcode = '22023';
    end if;
    return new;
  end if;

  select guarantee_options, listing_type, guarantee_options_explicit
    into v_options, v_type, v_explicit
    from public.listings where id = new.listing_id for share;
  if v_type = 'rent' and not v_explicit then
    v_options := array['Temporary custody of CINEC Student ID until item return (where permitted)', 'Temporary custody of NIC until item return (where permitted)'] || coalesce(v_options, array[]::text[]);
  end if;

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

revoke all on function public.guard_request_guarantee() from public, anon, authenticated;
revoke all on function public.browse_listings(text, text, bigint, numeric, numeric, text[], text, integer, integer) from public;
grant execute on function public.browse_listings(text, text, bigint, numeric, numeric, text[], text, integer, integer) to anon, authenticated;
commit;
