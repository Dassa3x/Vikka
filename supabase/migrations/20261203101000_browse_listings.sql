-- Day 2 (03 Dec 2026) - discovery: one server-side function for search,
-- filters, sorting and pagination.
--
-- Before this migration the browse screen filtered by type, category and
-- keyword on the server, but applied the price range, the condition and the
-- sort order in the browser to the first 60 rows only. A listing outside
-- those 60 rows was never found, and the result count was the count of the
-- page, not of the matching set.
--
-- public.browse_listings does everything in one statement:
--   * only approved listings (row-level security also applies, because the
--     function is SECURITY INVOKER);
--   * keyword search: every word must appear in the title, description,
--     location or category name, case-insensitively; '%' and '_' are ordinary
--     characters, not wildcards;
--   * type, category, minimum and maximum price, one or more conditions;
--   * sorting: newest, oldest, price low to high, price high to low, title;
--     every order ends with the listing id so pages are stable;
--   * pagination with limit and offset, and the total number of matches in
--     every row (total_count).
--
-- A price filter excludes an exchange listing without a cash amount, because
-- such a listing has no price to compare.
--
-- No private column is returned: rejection_reason and deactivated_at stay
-- out of the result.

begin;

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
    raise exception 'Unknown sort order: %', v_sort
      using errcode = '22023';
  end if;

  if p_min_price is not null and p_min_price < 0 then
    raise exception 'The minimum price cannot be negative'
      using errcode = '22023';
  end if;

  if p_max_price is not null and p_min_price is not null and p_max_price < p_min_price then
    raise exception 'The maximum price cannot be below the minimum price'
      using errcode = '22023';
  end if;

  -- Empty strings in the condition list are ignored; an empty list means no
  -- condition filter.
  if p_conditions is not null then
    select array_agg(value)
      into v_conditions
    from unnest(p_conditions) as value
    where value is not null and btrim(value) <> '';

    if v_conditions is null then
      v_conditions := array[]::text[];
    end if;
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
    l.guarantee_options,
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
          and position(
                word in lower(
                  l.title || ' ' || coalesce(l.description, '') || ' ' || l.location || ' ' || coalesce(c.name, '')
                )
              ) = 0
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
  limit v_limit
  offset v_offset;
end;
$$;

comment on function public.browse_listings(text, text, bigint, numeric, numeric, text[], text, integer, integer) is
  'Approved listings with server-side search, filters, sorting and pagination. Returns total_count in every row.';

revoke all on function public.browse_listings(text, text, bigint, numeric, numeric, text[], text, integer, integer)
  from public;

grant execute on function public.browse_listings(text, text, bigint, numeric, numeric, text[], text, integer, integer)
  to anon, authenticated;

commit;
