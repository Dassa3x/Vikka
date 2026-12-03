-- Day 1 (02 Dec 2026) - Dulakmi: persist the guarantee options a seller offers.
--
-- The listing wizard already collects guarantee options and the admin review
-- screen shows them, but the listings table had nowhere to store them. Without
-- this column a "saved" listing silently lost them on reload.
--
-- Rules: at most 5 options, no empty or null entries. The prohibited-content
-- rule (no identity uploads or document retention) stays a moderation check.

begin;

alter table public.listings
  add column if not exists guarantee_options text[] not null default '{}'::text[];

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.listings'::regclass
      and conname = 'listings_guarantee_options_rules'
  ) then
    alter table public.listings
      add constraint listings_guarantee_options_rules check (
        cardinality(guarantee_options) <= 5
        and array_position(guarantee_options, null) is null
        and array_position(guarantee_options, '') is null
      );
  end if;
end;
$$;

comment on column public.listings.guarantee_options is
  'Handover guarantees the seller offers (max 5). Shown to admins during review.';

commit;
