-- Day 3 (03 Dec 2026) - ratings for completed requests.
--
-- Either participant of a completed request may leave one rating for the
-- other. A rating cannot be edited or removed, so what a student read when
-- they rated stays true. The rater is never shown publicly: the listing page
-- shows only the average score and the number of ratings of the seller.
--
--   submit_rating          one rating per participant and request
--   list_my_ratings        given, received or all, with the other name
--   listing_rating_summary average and count for the seller of a listing

begin;

-- ===== Table =====

create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.requests(id) on delete restrict,
  listing_id uuid not null
    references public.listings(id) on delete restrict,
  rater_id uuid not null
    references public.profiles(id) on delete restrict,
  ratee_id uuid not null
    references public.profiles(id) on delete restrict,
  score smallint not null
    check (score between 1 and 5),
  comment text
    check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now(),

  constraint ratings_one_per_participant unique (request_id, rater_id),
  constraint ratings_not_self check (rater_id <> ratee_id)
);

comment on table public.ratings is
  'One rating per participant of a completed request. Readable by the two participants and by admins; the public sees only the summary.';

create index if not exists ratings_ratee_idx
  on public.ratings (ratee_id, created_at desc);

create index if not exists ratings_listing_idx
  on public.ratings (listing_id);

-- ===== Row-level security =====

alter table public.ratings enable row level security;

-- No INSERT, UPDATE or DELETE policy: only submit_rating writes.
revoke all on public.ratings from anon, authenticated;
grant select on public.ratings to authenticated;

drop policy if exists "ratings_read_participants_or_admin" on public.ratings;

create policy "ratings_read_participants_or_admin"
on public.ratings
for select
to authenticated
using (
  rater_id = (select auth.uid())
  or ratee_id = (select auth.uid())
  or public.is_admin()
);

-- ===== A listing with ratings cannot be deleted =====

create or replace function public.listings_prevent_history_loss()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.requests r where r.listing_id = old.id) then
    raise exception 'A listing with requests cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  if exists (select 1 from public.listing_moderation_log m where m.listing_id = old.id) then
    raise exception 'A listing with moderation history cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  if exists (select 1 from public.listing_reports p where p.listing_id = old.id) then
    raise exception 'A listing with reports cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  if exists (select 1 from public.ratings t where t.listing_id = old.id) then
    raise exception 'A listing with ratings cannot be deleted. Deactivate it instead.'
      using errcode = '23503';
  end if;

  return old;
end;
$$;

-- ===== Submit =====

create or replace function public.submit_rating(
  p_request_id uuid,
  p_score integer,
  p_comment text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_rating public.ratings%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to leave a rating'
      using errcode = '42501';
  end if;

  if p_score is null or p_score < 1 or p_score > 5 then
    raise exception 'Choose a score from 1 to 5'
      using errcode = '22023';
  end if;

  if v_comment is not null and char_length(v_comment) > 500 then
    raise exception 'The comment must be 500 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_request
  from public.requests
  where id = p_request_id;

  -- A request the caller is not part of must look the same as one that does
  -- not exist.
  if not found or (v_request.requester_id <> v_uid and v_request.owner_id <> v_uid) then
    raise exception 'Only the two participants can rate this request'
      using errcode = '42501';
  end if;

  if v_request.status <> 'completed' then
    raise exception 'Only a completed request can be rated'
      using errcode = '22023';
  end if;

  insert into public.ratings (request_id, listing_id, rater_id, ratee_id, score, comment)
  values (
    v_request.id,
    v_request.listing_id,
    v_uid,
    case when v_request.requester_id = v_uid then v_request.owner_id else v_request.requester_id end,
    p_score,
    v_comment
  )
  returning * into v_rating;

  return jsonb_build_object(
    'id', v_rating.id,
    'request_id', v_rating.request_id,
    'ratee_id', v_rating.ratee_id,
    'score', v_rating.score,
    'created_at', v_rating.created_at
  );
exception
  when unique_violation then
    raise exception 'You have already rated this request'
      using errcode = '23505';
end;
$$;

revoke all on function public.submit_rating(uuid, integer, text)
  from public, anon, authenticated;

grant execute on function public.submit_rating(uuid, integer, text)
  to authenticated;

-- ===== Own ratings =====

create or replace function public.list_my_ratings(p_direction text default 'received')
returns table (
  id uuid,
  request_id uuid,
  listing_id uuid,
  listing_title text,
  rater_id uuid,
  rater_name text,
  ratee_id uuid,
  ratee_name text,
  score smallint,
  comment text,
  created_at timestamptz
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
    raise exception 'You must be logged in to see your ratings'
      using errcode = '42501';
  end if;

  if p_direction is null or p_direction not in ('received', 'given', 'all') then
    raise exception 'Direction must be received, given or all'
      using errcode = '22023';
  end if;

  return query
  select
    t.id,
    t.request_id,
    t.listing_id,
    l.title,
    t.rater_id,
    pr.full_name,
    t.ratee_id,
    pe.full_name,
    t.score,
    t.comment,
    t.created_at
  from public.ratings t
  left join public.listings l on l.id = t.listing_id
  left join public.profiles pr on pr.id = t.rater_id
  left join public.profiles pe on pe.id = t.ratee_id
  where (t.ratee_id = v_uid or t.rater_id = v_uid)
    and (
      p_direction = 'all'
      or (p_direction = 'received' and t.ratee_id = v_uid)
      or (p_direction = 'given' and t.rater_id = v_uid)
    )
  order by t.created_at desc;
end;
$$;

revoke all on function public.list_my_ratings(text)
  from public, anon, authenticated;

grant execute on function public.list_my_ratings(text)
  to authenticated;

-- ===== Public summary for a listing =====

create or replace function public.listing_rating_summary(p_listing_id uuid)
returns table (
  seller_id uuid,
  average_score numeric,
  rating_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
  select
    l.seller_id,
    round(avg(t.score), 1),
    count(t.id)::integer
  from public.listings l
  left join public.ratings t on t.ratee_id = l.seller_id
  where l.id = p_listing_id
    and l.status = 'approved'
  group by l.seller_id;
end;
$$;

revoke all on function public.listing_rating_summary(uuid)
  from public, anon, authenticated;

grant execute on function public.listing_rating_summary(uuid)
  to anon, authenticated;

commit;
