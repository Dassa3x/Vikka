-- Day 3 (03 Dec 2026) - wishlist.
--
-- A signed-in student saves published listings and removes them again. The
-- wishlist is private: no other student and no admin reads it. A listing that
-- stops being published stays in the list, marked as unavailable, until the
-- student removes it.
--
--   add_to_wishlist      idempotent
--   remove_from_wishlist idempotent
--   list_my_wishlist     newest first, with the current listing status

begin;

create table if not exists public.wishlists (
  user_id uuid not null
    references public.profiles(id) on delete cascade,
  listing_id uuid not null
    references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);

comment on table public.wishlists is
  'Listings a student saved. Readable and writable only by the student who saved them.';

create index if not exists wishlists_user_created_idx
  on public.wishlists (user_id, created_at desc);

alter table public.wishlists enable row level security;

-- No table policy at all: only the functions below read or write.
revoke all on public.wishlists from anon, authenticated;

-- ===== Add =====

create or replace function public.add_to_wishlist(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
begin
  if v_uid is null then
    raise exception 'You must be logged in to save a listing'
      using errcode = '42501';
  end if;

  select status into v_status
  from public.listings
  where id = p_listing_id;

  if not found then
    raise exception 'Listing not found'
      using errcode = 'P0002';
  end if;

  if v_status <> 'approved' then
    raise exception 'Only published listings can be saved'
      using errcode = '22023';
  end if;

  insert into public.wishlists (user_id, listing_id)
  values (v_uid, p_listing_id)
  on conflict (user_id, listing_id) do nothing;

  return jsonb_build_object('listing_id', p_listing_id, 'saved', true);
end;
$$;

revoke all on function public.add_to_wishlist(uuid)
  from public, anon, authenticated;

grant execute on function public.add_to_wishlist(uuid)
  to authenticated;

-- ===== Remove =====

create or replace function public.remove_from_wishlist(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be logged in to change your wishlist'
      using errcode = '42501';
  end if;

  delete from public.wishlists
  where user_id = v_uid
    and listing_id = p_listing_id;

  return jsonb_build_object('listing_id', p_listing_id, 'saved', false);
end;
$$;

revoke all on function public.remove_from_wishlist(uuid)
  from public, anon, authenticated;

grant execute on function public.remove_from_wishlist(uuid)
  to authenticated;

-- ===== List =====

create or replace function public.list_my_wishlist()
returns table (
  listing_id uuid,
  title text,
  listing_type text,
  price numeric,
  price_period text,
  location text,
  listing_status text,
  saved_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be logged in to see your wishlist'
      using errcode = '42501';
  end if;

  return query
  select
    w.listing_id,
    l.title,
    l.listing_type,
    l.price,
    l.price_period,
    l.location,
    l.status,
    w.created_at
  from public.wishlists w
  join public.listings l on l.id = w.listing_id
  where w.user_id = v_uid
  order by w.created_at desc;
end;
$$;

revoke all on function public.list_my_wishlist()
  from public, anon, authenticated;

grant execute on function public.list_my_wishlist()
  to authenticated;

commit;
