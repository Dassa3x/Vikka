begin;

-- Return only the listing data the approval queue needs and the seller's
-- display name. Profile rows remain private; no email or contact details are
-- exposed to the browser.
create or replace function public.admin_list_pending_listings()
returns table (
  id uuid,
  seller_id uuid,
  seller_name text,
  title text,
  description text,
  category_id bigint,
  listing_type text,
  price numeric,
  price_period text,
  location text,
  condition text,
  guarantee_options text[],
  guarantee_options_explicit boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can review pending listings'
      using errcode = '42501';
  end if;

  return query
  select l.id,
         l.seller_id,
         coalesce(nullif(btrim(p.full_name), ''),
                  nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data->>'name'), ''),
                  'Unknown seller'),
         l.title,
         l.description,
         l.category_id,
         l.listing_type,
         l.price,
         l.price_period,
         l.location,
         l.condition,
         l.guarantee_options,
         l.guarantee_options_explicit,
         l.created_at
  from public.listings l
  left join public.profiles p on p.id = l.seller_id
  left join auth.users u on u.id = l.seller_id
  where l.status = 'pending'
  order by l.created_at asc, l.id asc;
end;
$$;

revoke all on function public.admin_list_pending_listings()
  from public, anon, authenticated;
grant execute on function public.admin_list_pending_listings()
  to authenticated;
comment on function public.admin_list_pending_listings() is
  'Admin-only pending listing review data, including seller display names but no email or private contact fields.';

commit;
