-- Listing fees replace the old display-only commission estimate.
--
-- Rollout contract:
--   * Rent, sell and exchange share one account-level free publication.
--   * Donations are always free and never consume that publication.
--   * A new submission snapshots a server-calculated 5% fee and reserves the
--     free benefit, if available, in the same transaction as entering review.
--   * Admin approval publishes free/donation/legacy listings immediately;
--     fee-bearing listings move to the private awaiting_payment status.
--   * Only a verified service-role payment event can publish those listings.
--   * Existing published and already-pending listings are grandfathered. No
--     existing listing price, request, transaction or payment row is changed.

begin;

-- ===== Listing fee and exchange-value snapshots =====
alter table public.listings
  add column if not exists estimated_item_value numeric(12,2),
  add column if not exists listing_fee_amount numeric(12,2) not null default 0,
  add column if not exists listing_fee_basis numeric(12,2),
  add column if not exists listing_fee_currency text not null default 'LKR',
  add column if not exists listing_fee_status text not null default 'unsubmitted',
  add column if not exists listing_fee_policy_version smallint not null default 1,
  add column if not exists listing_fee_revision integer not null default 0,
  add column if not exists listing_fee_confirmed_at timestamptz,
  add column if not exists listing_fee_paid_at timestamptz;

alter table public.listings
  drop constraint if exists listings_status_check;
alter table public.listings
  add constraint listings_status_check
  check (status in ('draft', 'pending', 'approved', 'rejected', 'deactivated', 'transferred', 'awaiting_payment'));

-- Migration-time rows are grandfathered rather than charged. Published
-- eligible listings count as the first-free benefit already used; a pending
-- eligible listing reserves it until it is published, rejected or withdrawn.
update public.listings
set listing_fee_amount = 0,
    listing_fee_basis = null,
    listing_fee_currency = 'LKR',
    listing_fee_policy_version = 0,
    listing_fee_revision = 0,
    listing_fee_confirmed_at = null,
    listing_fee_paid_at = null,
    listing_fee_status = case
      when listing_type = 'donate' then 'donation'
      when status in ('approved', 'deactivated', 'transferred', 'pending') then 'legacy_exempt'
      else 'unsubmitted'
    end;

alter table public.listings
  drop constraint if exists listings_fee_amount_rules;
alter table public.listings
  add constraint listings_fee_amount_rules
  check (listing_fee_amount >= 0 and (listing_fee_basis is null or listing_fee_basis >= 0));
alter table public.listings
  drop constraint if exists listings_fee_currency_rules;
alter table public.listings
  add constraint listings_fee_currency_rules
  check (listing_fee_currency = 'LKR');
alter table public.listings
  drop constraint if exists listings_fee_status_rules;
alter table public.listings
  add constraint listings_fee_status_rules
  check (listing_fee_status in ('unsubmitted', 'free_reserved', 'free_published', 'fee_due', 'paid', 'donation', 'legacy_exempt'));
alter table public.listings
  drop constraint if exists listings_fee_policy_version_rules;
alter table public.listings
  add constraint listings_fee_policy_version_rules
  check (listing_fee_policy_version in (0, 1));
alter table public.listings
  drop constraint if exists listings_estimated_item_value_rules;
alter table public.listings
  add constraint listings_estimated_item_value_rules
  check (estimated_item_value is null or estimated_item_value > 0);
alter table public.listings
  drop constraint if exists listings_fee_revision_rules;
alter table public.listings
  add constraint listings_fee_revision_rules
  check (listing_fee_revision >= 0);

-- The moderation audit records the actual lifecycle state, including an
-- approval that is still private while its publication fee is unpaid.
alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_previous_status_check;
alter table public.listing_moderation_log
  add constraint listing_moderation_log_previous_status_check
  check (previous_status in ('draft', 'pending', 'approved', 'awaiting_payment', 'rejected', 'deactivated', 'transferred'));
alter table public.listing_moderation_log
  drop constraint if exists listing_moderation_log_new_status_check;
alter table public.listing_moderation_log
  add constraint listing_moderation_log_new_status_check
  check (new_status in ('draft', 'pending', 'approved', 'awaiting_payment', 'rejected', 'deactivated', 'transferred'));

comment on column public.listings.estimated_item_value is
  'Owner-estimated LKR value used only as the Exchange listing-fee basis; separate from price/cash agreed between the parties.';
comment on column public.listings.listing_fee_amount is
  'Vikka listing publication fee in listing_fee_currency. Never deducted from the asking price or seller proceeds.';
comment on column public.listings.listing_fee_basis is
  'Price snapshot used to calculate the listing fee: asking price, daily rent rate, or estimated exchange item value.';
comment on column public.listings.listing_fee_status is
  'Separate fee state: awaiting_payment is represented by listings.status while the approved listing remains private.';

-- ===== Account-level first-free reservation and permanent consumption =====
create table if not exists public.listing_fee_accounts (
  seller_id uuid primary key references public.profiles(id) on delete restrict,
  -- Deliberately not an FK: the delete trigger releases a pre-publication
  -- reservation, while a consumed benefit survives the listing's deletion.
  reserved_listing_id uuid unique,
  reserved_at timestamptz,
  consumed_listing_id uuid,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint listing_fee_account_reservation_pair check
    ((reserved_listing_id is null) = (reserved_at is null)),
  constraint listing_fee_account_consumption_pair check
    ((consumed_listing_id is null) = (consumed_at is null)),
  constraint listing_fee_account_consumed_no_reservation check
    (consumed_at is null or reserved_listing_id is null)
);

create index if not exists listing_fee_accounts_reserved_idx
  on public.listing_fee_accounts (reserved_listing_id)
  where reserved_listing_id is not null;

alter table public.listing_fee_accounts enable row level security;
revoke all on public.listing_fee_accounts from public, anon, authenticated, service_role;

-- Existing published listings are not charged. They mark the shared first-free
-- benefit as used for future submissions; the earliest historic eligible
-- publication is retained as the account's reference listing.
insert into public.listing_fee_accounts (seller_id, consumed_listing_id, consumed_at)
select distinct on (l.seller_id)
       l.seller_id, l.id, coalesce(l.updated_at, l.created_at, now())
from public.listings l
where l.listing_type in ('rent', 'sell', 'exchange')
  and l.status in ('approved', 'deactivated', 'transferred')
order by l.seller_id, l.created_at, l.id
on conflict (seller_id) do nothing;

-- If an account has no prior publication, reserve its one benefit for the
-- oldest listing already pending at rollout. Every pending row remains
-- grandfathered and is never retroactively charged.
with first_pending as (
  select distinct on (l.seller_id) l.seller_id, l.id, l.created_at
  from public.listings l
  left join public.listing_fee_accounts a on a.seller_id = l.seller_id
  where l.listing_type in ('rent', 'sell', 'exchange')
    and l.status = 'pending'
    and a.consumed_at is null
  order by l.seller_id, l.created_at, l.id
)
insert into public.listing_fee_accounts (seller_id, reserved_listing_id, reserved_at)
select seller_id, id, coalesce(created_at, now()) from first_pending
on conflict (seller_id) do update
set reserved_listing_id = excluded.reserved_listing_id,
    reserved_at = excluded.reserved_at,
    updated_at = now()
where public.listing_fee_accounts.consumed_at is null
  and public.listing_fee_accounts.reserved_listing_id is null;

-- ===== Private payment/order history =====
create table if not exists public.listing_fee_payments (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  fee_revision integer not null check (fee_revision > 0),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null check (currency = 'LKR'),
  provider text,
  provider_payment_id text,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'cancelled', 'superseded', 'reconciliation_required')),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  verified_at timestamptz
);

create unique index if not exists listing_fee_payments_one_pending_revision_idx
  on public.listing_fee_payments (listing_id, fee_revision)
  where status = 'pending';
create unique index if not exists listing_fee_payments_provider_payment_idx
  on public.listing_fee_payments (provider, provider_payment_id)
  where provider is not null and provider_payment_id is not null;
create index if not exists listing_fee_payments_owner_idx
  on public.listing_fee_payments (seller_id, created_at desc);

create table if not exists public.listing_fee_payment_events (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.listing_fee_payments(id) on delete restrict,
  provider text not null,
  provider_event_id text not null,
  provider_payment_id text,
  event_status text not null check (event_status in ('succeeded', 'failed', 'cancelled')),
  amount numeric(12,2) not null,
  currency text not null,
  result text not null default 'received'
    check (result in ('received', 'paid', 'failed', 'cancelled', 'duplicate', 'stale', 'mismatch', 'reconciliation_required')),
  received_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);

alter table public.listing_fee_payments enable row level security;
alter table public.listing_fee_payment_events enable row level security;
revoke all on public.listing_fee_payments, public.listing_fee_payment_events
  from public, anon, authenticated, service_role;

-- ===== Fee calculation and quote (read-only; no reservation until submit) =====
create or replace function public.calculate_listing_fee(
  p_listing_type text,
  p_price numeric,
  p_estimated_item_value numeric
)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_basis numeric;
begin
  if p_listing_type = 'donate' then return 0; end if;
  if p_listing_type not in ('rent', 'sell', 'exchange') then
    raise exception 'Unknown listing type' using errcode = '22023';
  end if;
  v_basis := case
    when p_listing_type in ('rent', 'sell') then p_price
    when p_listing_type = 'exchange' then p_estimated_item_value
  end;
  if v_basis is null or v_basis <= 0 then
    raise exception 'Enter a positive fee basis before checking the listing fee' using errcode = '22023';
  end if;
  return round(v_basis * 0.05, 2);
end;
$$;
revoke all on function public.calculate_listing_fee(text, numeric, numeric)
  from public, anon, authenticated, service_role;

create or replace function public.get_listing_fee_quote(
  p_listing_type text,
  p_price numeric,
  p_estimated_item_value numeric,
  p_listing_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_basis numeric;
  v_fee numeric;
  v_free_available boolean := false;
  v_consumed_at timestamptz;
  v_reserved_listing_id uuid;
  v_benefit text;
  v_message text;
begin
  perform public.require_marketplace_access('check a listing fee');
  if p_listing_type not in ('rent', 'sell', 'exchange', 'donate') then
    raise exception 'Unknown listing type' using errcode = '22023';
  end if;
  if p_listing_id is not null and not exists (
    select 1 from public.listings l where l.id = p_listing_id and l.seller_id = v_uid
  ) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;

  if p_listing_type = 'donate' then
    return jsonb_build_object(
      'listing_type', p_listing_type, 'fee_amount', 0, 'fee_basis', null,
      'currency', 'LKR', 'rate_percent', 0, 'benefit', 'donation',
      'message', 'Donation listing — Rs. 0'
    );
  end if;

  v_basis := case when p_listing_type in ('rent', 'sell') then p_price else p_estimated_item_value end;
  v_fee := public.calculate_listing_fee(p_listing_type, p_price, p_estimated_item_value);
  select a.consumed_at, a.reserved_listing_id
    into v_consumed_at, v_reserved_listing_id
  from public.listing_fee_accounts a
  where a.seller_id = v_uid;

  v_free_available := v_consumed_at is null
    and (v_reserved_listing_id is null or v_reserved_listing_id = p_listing_id);
  if v_free_available then
    v_fee := 0;
    v_benefit := 'first_free';
    v_message := 'First listing free — Rs. 0';
  else
    v_benefit := 'fee_due';
    v_message := 'Pay after admin approval to publish.';
  end if;

  return jsonb_build_object(
    'listing_type', p_listing_type, 'fee_amount', v_fee, 'fee_basis', v_basis,
    'currency', 'LKR', 'rate_percent', case when v_fee = 0 then 0 else 5 end,
    'benefit', v_benefit, 'message', v_message
  );
end;
$$;
revoke all on function public.get_listing_fee_quote(text, numeric, numeric, uuid)
  from public, anon, service_role;
grant execute on function public.get_listing_fee_quote(text, numeric, numeric, uuid)
  to authenticated;

-- ===== Submission: quote confirmation, first-free reservation and review are atomic =====
create or replace function public.submit_listing_for_review(
  p_listing_id uuid,
  p_confirmed_fee_amount numeric,
  p_confirmed_fee_basis numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
  v_account public.listing_fee_accounts%rowtype;
  v_basis numeric;
  v_fee numeric;
  v_status text;
  v_fee_message text;
  v_expected numeric;
begin
  perform public.require_marketplace_access('submit a listing');
  select * into v_listing
  from public.listings l
  where l.id = p_listing_id and l.seller_id = v_uid
  for update;
  if not found then raise exception 'Listing not found' using errcode = 'P0002'; end if;

  -- A retry after a lost response does not reserve another benefit or create
  -- a second review submission.
  if v_listing.status = 'pending' then
    if v_listing.listing_fee_policy_version = 0
       or v_listing.listing_fee_status in ('free_reserved', 'fee_due', 'donation', 'legacy_exempt', 'paid', 'free_published') then
      return jsonb_build_object(
        'listing_id', v_listing.id, 'status', v_listing.status,
        'listing_fee_status', v_listing.listing_fee_status,
        'listing_fee_amount', v_listing.listing_fee_amount,
        'listing_fee_basis', v_listing.listing_fee_basis,
        'listing_fee_currency', v_listing.listing_fee_currency,
        'idempotent', true
      );
    end if;
    raise exception 'This listing is already in review' using errcode = '22023';
  end if;
  if v_listing.status not in ('draft', 'rejected', 'approved', 'deactivated') then
    raise exception 'Only a draft, rejected, published, or deactivated listing can be submitted for review' using errcode = '22023';
  end if;

  -- Edits to a listing that has already published do not create a second
  -- listing fee; its original payment/waiver remains attached to that listing.
  if v_listing.listing_fee_status in ('paid', 'free_published', 'legacy_exempt', 'donation') then
    perform pg_catalog.set_config('vikka.listing_fee_write', p_listing_id::text, true);
    perform pg_catalog.set_config('vikka.listing_submission_id', p_listing_id::text, true);
    update public.listings
    set status = 'pending'
    where id = p_listing_id;
    return jsonb_build_object(
      'listing_id', p_listing_id, 'status', 'pending',
      'listing_fee_status', v_listing.listing_fee_status,
      'listing_fee_amount', v_listing.listing_fee_amount,
      'listing_fee_basis', v_listing.listing_fee_basis,
      'listing_fee_currency', v_listing.listing_fee_currency,
      'idempotent', false
    );
  end if;

  if v_listing.listing_type = 'donate' then
    v_fee := 0;
    v_basis := null;
    v_status := 'donation';
    v_fee_message := 'Donation listing — Rs. 0';
  else
    insert into public.listing_fee_accounts (seller_id)
    values (v_uid)
    on conflict (seller_id) do nothing;
    select * into v_account
    from public.listing_fee_accounts a
    where a.seller_id = v_uid
    for update;

    v_basis := case
      when v_listing.listing_type in ('rent', 'sell') then v_listing.price
      when v_listing.listing_type = 'exchange' then v_listing.estimated_item_value
    end;
    v_expected := public.calculate_listing_fee(
      v_listing.listing_type, v_listing.price, v_listing.estimated_item_value
    );
    if v_account.consumed_at is null
       and (v_account.reserved_listing_id is null or v_account.reserved_listing_id = p_listing_id) then
      v_fee := 0;
      v_status := 'free_reserved';
      v_fee_message := 'First listing free — Rs. 0';
    else
      v_fee := v_expected;
      v_status := 'fee_due';
      v_fee_message := 'Pay after admin approval to publish.';
    end if;
  end if;

  if p_confirmed_fee_amount is null
     or p_confirmed_fee_amount is distinct from v_fee
     or p_confirmed_fee_basis is distinct from v_basis then
    raise exception 'The listing fee changed. Review the updated fee and confirm before submitting.'
      using errcode = '22023', hint = 'listing_fee_confirmation_required';
  end if;

  perform pg_catalog.set_config('vikka.listing_fee_write', p_listing_id::text, true);
  perform pg_catalog.set_config('vikka.listing_submission_id', p_listing_id::text, true);
  update public.listings
  set status = 'pending',
      listing_fee_amount = v_fee,
      listing_fee_basis = v_basis,
      listing_fee_currency = 'LKR',
      listing_fee_status = v_status,
      listing_fee_policy_version = 1,
      listing_fee_revision = greatest(listing_fee_revision, 0) + 1,
      listing_fee_confirmed_at = now(),
      listing_fee_paid_at = null
  where id = p_listing_id;

  if v_status = 'free_reserved' then
    update public.listing_fee_accounts
    set reserved_listing_id = p_listing_id,
        reserved_at = now(),
        updated_at = now()
    where seller_id = v_uid;
  end if;

  return jsonb_build_object(
    'listing_id', p_listing_id, 'status', 'pending',
    'listing_fee_status', v_status, 'listing_fee_amount', v_fee,
    'listing_fee_basis', v_basis, 'listing_fee_currency', 'LKR',
    'message', v_fee_message, 'idempotent', false
  );
end;
$$;
revoke all on function public.submit_listing_for_review(uuid, numeric, numeric)
  from public, anon, service_role;
grant execute on function public.submit_listing_for_review(uuid, numeric, numeric)
  to authenticated;

-- A client cannot write fee snapshots or bypass the confirmation/reservation
-- RPC by directly setting status = pending.
create or replace function public.listings_listing_fee_owner_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce((select auth.role()), '');
  v_uid uuid := (select auth.uid());
  v_fee_write_id text := coalesce(current_setting('vikka.listing_fee_write', true), '');
  v_submission_id text := coalesce(current_setting('vikka.listing_submission_id', true), '');
begin
  if v_role not in ('anon', 'authenticated') then return new; end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'Create a draft and submit it through the listing-fee confirmation step'
        using errcode = '42501';
    end if;
    if new.seller_id <> v_uid then
      raise exception 'You can only create listings for yourself' using errcode = '42501';
    end if;
    if new.listing_fee_amount <> 0
       or new.listing_fee_basis is not null
       or new.listing_fee_currency <> 'LKR'
       or new.listing_fee_status <> 'unsubmitted'
       or new.listing_fee_policy_version <> 1
       or new.listing_fee_revision <> 0
       or new.listing_fee_confirmed_at is not null
       or new.listing_fee_paid_at is not null then
      raise exception 'Listing fee fields are set by Vikka, not by the listing form'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.seller_id = v_uid then
    if old.status = 'transferred' and new.status is distinct from old.status then
      raise exception 'This listing was transferred after a completed request and can no longer be changed'
        using errcode = '22023';
    end if;
    if new.listing_fee_amount is distinct from old.listing_fee_amount
       or new.listing_fee_basis is distinct from old.listing_fee_basis
       or new.listing_fee_currency is distinct from old.listing_fee_currency
       or new.listing_fee_status is distinct from old.listing_fee_status
       or new.listing_fee_policy_version is distinct from old.listing_fee_policy_version
       or new.listing_fee_revision is distinct from old.listing_fee_revision
       or new.listing_fee_confirmed_at is distinct from old.listing_fee_confirmed_at
       or new.listing_fee_paid_at is distinct from old.listing_fee_paid_at then
      if v_fee_write_id <> old.id::text then
        raise exception 'Listing fee details are set by Vikka, not by the listing form'
          using errcode = '42501';
      end if;
    end if;
    if new.status = 'pending' and old.status is distinct from 'pending'
       and v_submission_id <> old.id::text then
      raise exception 'Confirm the current listing fee before submitting for admin review'
        using errcode = '42501', hint = 'listing_fee_confirmation_required';
    end if;
    if old.status = 'pending' and (
      new.title is distinct from old.title
      or new.description is distinct from old.description
      or new.category_id is distinct from old.category_id
      or new.listing_type is distinct from old.listing_type
      or new.price is distinct from old.price
      or new.estimated_item_value is distinct from old.estimated_item_value
      or new.price_period is distinct from old.price_period
      or new.location is distinct from old.location
      or new.condition is distinct from old.condition
      or new.guarantee_options is distinct from old.guarantee_options
    ) then
      raise exception 'Withdraw the pending listing before editing it'
        using errcode = '22023';
    end if;
    if old.status = 'approved' and new.status = 'draft' then
      raise exception 'A published listing can only return to draft through a fee-basis edit'
        using errcode = '42501';
    end if;
    if new.status is distinct from old.status and new.status in ('approved', 'awaiting_payment', 'rejected') then
      raise exception 'Only the admin review and verified payment flows can set this listing status'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.listings_listing_fee_owner_guard()
  from public, anon, authenticated;

drop trigger if exists a_listing_fee_owner_guard on public.listings;
create trigger a_listing_fee_owner_guard
before insert or update on public.listings
for each row execute function public.listings_listing_fee_owner_guard();

-- Extend the existing owner transition guard for the private approved-awaiting
-- payment state and make the exchange estimate part of reviewed listing text.
create or replace function public.listings_enforce_owner_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_content_changed boolean;
  v_fee_basis_changed boolean;
  v_check_limits boolean := false;
  v_max_title integer;
  v_max_description integer;
  v_max_price numeric;
  v_max_guarantees integer;
begin
  if coalesce((select auth.role()), '') not in ('anon', 'authenticated') then
    return new;
  end if;
  if v_uid is null then
    raise exception 'You must be logged in to change a listing' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.seller_id <> v_uid then
      raise exception 'You can only create listings for yourself' using errcode = '42501';
    end if;
    if new.status <> 'draft' then
      raise exception 'A new listing starts as a draft' using errcode = '42501';
    end if;
    if public.is_account_suspended(v_uid) then
      raise exception 'Your account is suspended. You cannot create new listings.'
        using errcode = '42501', hint = 'account_suspended';
    end if;
    new.deactivated_at := null;
    v_check_limits := true;
  else
    if new.seller_id <> old.seller_id then
      raise exception 'The owner of a listing cannot be changed' using errcode = '42501';
    end if;
    if new.seller_id <> v_uid then
      return new;
    end if;
    if old.status = 'transferred' then
      raise exception 'This listing was transferred after a completed request and can no longer be changed'
        using errcode = '22023';
    end if;

    v_content_changed :=
      new.title is distinct from old.title
      or new.description is distinct from old.description
      or new.category_id is distinct from old.category_id
      or new.listing_type is distinct from old.listing_type
      or new.price is distinct from old.price
      or new.estimated_item_value is distinct from old.estimated_item_value
      or new.price_period is distinct from old.price_period
      or new.location is distinct from old.location
      or new.condition is distinct from old.condition
      or new.guarantee_options is distinct from old.guarantee_options
      or new.guarantee_options_explicit is distinct from old.guarantee_options_explicit;
    v_fee_basis_changed :=
      new.listing_type is distinct from old.listing_type
      or (new.listing_type in ('rent', 'sell') and new.price is distinct from old.price)
      or (new.listing_type = 'exchange' and new.estimated_item_value is distinct from old.estimated_item_value);

    if exists (
      select 1 from public.listing_visibility_state s
      where s.listing_id = old.id and s.restored_at is null
    ) and (v_content_changed or new.status is distinct from old.status) then
      raise exception 'Only an admin can change a listing hidden for moderation' using errcode = '42501';
    end if;
    if new.status = 'rejected' and old.status <> 'rejected' then
      raise exception 'Only admins can reject listings' using errcode = '42501';
    end if;
    if (v_content_changed or (new.status = 'pending' and old.status <> 'pending'))
       and new.status = 'pending'
       and public.is_account_suspended(v_uid) then
      raise exception 'Your account is suspended. You cannot submit new listings for review.'
        using errcode = '42501', hint = 'account_suspended';
    end if;

    if new.status = 'approved' then
      if old.status <> 'approved' then
        raise exception 'Only admins can approve listings' using errcode = '42501';
      end if;
      if v_content_changed then
        -- A basis edit goes to draft so the owner must confirm a fresh quote.
        -- Other edits return to moderation without changing the fee snapshot.
        new.status := case when v_fee_basis_changed then 'draft' else 'pending' end;
      end if;
    end if;
    if old.status = 'awaiting_payment' and v_content_changed then
      -- Any edit after approval invalidates checkout and needs fresh fee
      -- confirmation and review, even when the basis itself did not change.
      new.status := 'draft';
    end if;

    if not (
      (old.status = 'draft' and new.status in ('draft', 'pending'))
      or (old.status = 'pending' and new.status in ('pending', 'draft'))
      or (old.status = 'rejected' and new.status in ('rejected', 'draft', 'pending'))
      or (old.status = 'approved' and new.status in ('approved', 'pending', 'draft', 'deactivated'))
      or (old.status = 'deactivated' and new.status in ('deactivated', 'pending'))
      or (old.status = 'awaiting_payment' and new.status in ('awaiting_payment', 'draft', 'pending'))
      or (old.status in ('approved', 'deactivated') and new.status = 'transferred')
    ) then
      raise exception 'A listing cannot move from % to %', old.status, new.status using errcode = '42501';
    end if;

    if new.status = 'deactivated' and old.status <> 'deactivated' then
      new.deactivated_at := now();
    elsif new.status not in ('deactivated', 'transferred') then
      new.deactivated_at := null;
    end if;
    v_check_limits := v_content_changed
      or (new.status in ('pending', 'approved') and new.status <> old.status);
  end if;

  if v_check_limits then
    select s.max_title_chars, s.max_description_chars, s.max_price, s.max_guarantee_options
      into v_max_title, v_max_description, v_max_price, v_max_guarantees
    from public.marketplace_settings s where s.singleton = true;
    if char_length(coalesce(new.title, '')) > v_max_title then
      raise exception 'Listing title must be % characters or fewer', v_max_title using errcode = '22023';
    end if;
    if char_length(coalesce(new.description, '')) > v_max_description then
      raise exception 'Listing description must be % characters or fewer', v_max_description using errcode = '22023';
    end if;
    if new.price is not null and new.price > v_max_price then
      raise exception 'Listing price exceeds the current maximum' using errcode = '22023';
    end if;
    if new.estimated_item_value is not null and new.estimated_item_value > v_max_price then
      raise exception 'Estimated item value exceeds the current maximum' using errcode = '22023';
    end if;
    if coalesce(cardinality(array_remove(new.guarantee_options, '')), 0) > v_max_guarantees then
      raise exception 'A listing can have at most % guarantee options', v_max_guarantees using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.listings_enforce_owner_rules()
  from public, anon, authenticated;

-- An owner may update photos while editing an approved-but-unpaid listing.
-- The image trigger below returns that listing to a private draft, invalidates
-- its old checkout revision and requires a fresh fee confirmation/review.
drop policy if exists listing_images_insert_own on public.listing_images;
create policy listing_images_insert_own
on public.listing_images
for insert to authenticated
with check (
  exists (
    select 1 from public.listings l
    where l.id = listing_images.listing_id
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated', 'awaiting_payment')
  )
);
drop policy if exists listing_images_delete_own on public.listing_images;
create policy listing_images_delete_own
on public.listing_images
for delete to authenticated
using (
  exists (
    select 1 from public.listings l
    where l.id = listing_images.listing_id
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated', 'awaiting_payment')
  )
);

drop policy if exists listing_storage_insert_own on storage.objects;
create policy listing_storage_insert_own
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 2
  and storage.filename(name) not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1 from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated', 'awaiting_payment')
  )
);
drop policy if exists listing_storage_delete_own on storage.objects;
create policy listing_storage_delete_own
on storage.objects
for delete to authenticated
using (
  bucket_id = 'listing-review'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and cardinality(storage.foldername(name)) = 2
  and storage.filename(name) not in ('.', '..')
  and public.current_user_has_marketplace_access()
  and exists (
    select 1 from public.listings l
    where l.id::text = (storage.foldername(name))[2]
      and l.seller_id = (select auth.uid())
      and l.status in ('draft', 'pending', 'rejected', 'approved', 'deactivated', 'awaiting_payment')
  )
);

create or replace function public.reset_listing_status_on_image_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_listing_id uuid;
begin
  if tg_op = 'DELETE' then target_listing_id := old.listing_id;
  else target_listing_id := new.listing_id;
  end if;

  -- Preserve the established photo-review rule: only a published listing
  -- returns to moderation when its photos change. A pending listing stays in
  -- review; an approved-but-unpaid listing becomes a private draft and its
  -- checkout revision is invalidated by the listing-fee lifecycle trigger.
  if exists (
    select 1 from public.listings l
    where l.id = target_listing_id and l.status = 'approved'
  ) then
    perform pg_catalog.set_config('vikka.listing_submission_id', target_listing_id::text, true);
    update public.listings set status = 'pending'
    where id = target_listing_id and status = 'approved';
    perform pg_catalog.set_config('vikka.listing_submission_id', '', true);
  elsif exists (
    select 1 from public.listings l
    where l.id = target_listing_id and l.status = 'awaiting_payment'
  ) then
    update public.listings set status = 'draft'
    where id = target_listing_id and status = 'awaiting_payment';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.reset_listing_status_on_image_change()
  from public, anon, authenticated;

-- A newer legacy listing may win review while a v1 listing has reserved the
-- free benefit. The latter is returned to drafts; tell the owner why.
alter table public.notifications
  drop constraint if exists notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check
  check (kind in (
    'request_received', 'request_accepted', 'request_declined', 'request_cancelled',
    'handover_confirmed', 'exchange_completed', 'return_reported',
    'listing_approved', 'listing_rejected', 'listing_submitted', 'listing_removed',
    'listing_fee_confirmation_required'
  ));

-- ===== Publication, release, editing and permanent account consumption =====
create or replace function public.consume_listing_first_free_benefit(
  p_seller_id uuid,
  p_published_listing_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account public.listing_fee_accounts%rowtype;
  v_reserved public.listings%rowtype;
begin
  insert into public.listing_fee_accounts (seller_id)
  values (p_seller_id)
  on conflict (seller_id) do nothing;
  select * into v_account
  from public.listing_fee_accounts a
  where a.seller_id = p_seller_id
  for update;
  if v_account.consumed_at is not null then return; end if;

  if v_account.reserved_listing_id is not null
     and v_account.reserved_listing_id <> p_published_listing_id then
    select * into v_reserved from public.listings l
    where l.id = v_account.reserved_listing_id
    for update;
    if found and v_reserved.status = 'pending'
       and v_reserved.listing_fee_status = 'free_reserved'
       and v_reserved.listing_fee_policy_version = 1 then
      -- A grandfathered pending listing published first. Return the newer
      -- free-reserved submission to draft so its owner can confirm the newly
      -- payable amount and receive fresh admin review.
      perform pg_catalog.set_config('vikka.listing_fee_write', v_reserved.id::text, true);
      update public.listings
      set status = 'draft',
          listing_fee_amount = 0,
          listing_fee_basis = null,
          listing_fee_status = 'unsubmitted',
          listing_fee_revision = listing_fee_revision + 1,
          listing_fee_confirmed_at = null,
          listing_fee_paid_at = null
      where id = v_reserved.id;
      perform public.add_notification(
        p_seller_id,
        'listing_fee_confirmation_required',
        'Confirm the updated listing fee',
        v_reserved.title || ' was returned to drafts because an earlier grandfathered listing used your first-free publication. Review the fee and resubmit for admin approval.',
        null,
        v_reserved.id
      );
    end if;
  end if;

  update public.listing_fee_accounts
  set reserved_listing_id = null,
      reserved_at = null,
      consumed_listing_id = p_published_listing_id,
      consumed_at = now(),
      updated_at = now()
  where seller_id = p_seller_id;
end;
$$;
revoke all on function public.consume_listing_first_free_benefit(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.listings_listing_fee_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing_fee_status text;
begin
  if tg_op = 'DELETE' then
    if old.listing_fee_status = 'free_reserved' then
      update public.listing_fee_accounts
      set reserved_listing_id = null, reserved_at = null, updated_at = now()
      where seller_id = old.seller_id and reserved_listing_id = old.id and consumed_at is null;
    end if;
    return old;
  end if;

  if old.status = 'pending' and new.status in ('draft', 'rejected') then
    if old.listing_fee_status in ('free_reserved', 'legacy_exempt') then
      update public.listing_fee_accounts
      set reserved_listing_id = null, reserved_at = null, updated_at = now()
      where seller_id = old.seller_id and reserved_listing_id = old.id and consumed_at is null;
    end if;
    if old.listing_fee_status in ('free_reserved', 'fee_due', 'unsubmitted')
       or (old.listing_fee_status = 'legacy_exempt' and old.listing_fee_policy_version = 0) then
      perform pg_catalog.set_config('vikka.listing_fee_write', new.id::text, true);
      update public.listings
      set listing_fee_amount = 0,
          listing_fee_basis = null,
          listing_fee_status = 'unsubmitted',
          listing_fee_policy_version = 1,
          listing_fee_revision = greatest(listing_fee_revision, 0) + 1,
          listing_fee_confirmed_at = null,
          listing_fee_paid_at = null
      where id = new.id;
      perform pg_catalog.set_config('vikka.listing_fee_write', '', true);
    end if;
  elsif old.status = 'approved' and new.status = 'draft'
        and (
          old.listing_type is distinct from new.listing_type
          or (new.listing_type in ('rent', 'sell') and old.price is distinct from new.price)
          or (new.listing_type = 'exchange' and old.estimated_item_value is distinct from new.estimated_item_value)
        ) then
    -- A fee-basis change to an already-published listing requires a fresh
    -- owner-confirmed quote and review. Consumption of any prior free benefit
    -- is intentionally retained in listing_fee_accounts.
    update public.listing_fee_payments
    set status = 'superseded',
        failure_reason = 'The listing fee basis changed; a fresh confirmed review is required.',
        updated_at = now()
    where listing_id = new.id and status = 'pending';
    perform pg_catalog.set_config('vikka.listing_fee_write', new.id::text, true);
    update public.listings
    set listing_fee_amount = 0,
        listing_fee_basis = null,
        listing_fee_status = 'unsubmitted',
        listing_fee_policy_version = 1,
        listing_fee_revision = listing_fee_revision + 1,
        listing_fee_confirmed_at = null,
        listing_fee_paid_at = null
    where id = new.id;
  elsif old.status = 'awaiting_payment' and new.status in ('draft', 'pending') then
    update public.listing_fee_payments
    set status = 'superseded',
        failure_reason = 'Listing content changed before payment; a fresh admin review is required.',
        updated_at = now()
    where listing_id = new.id and status = 'pending';
    if old.listing_fee_status = 'free_reserved' then
      update public.listing_fee_accounts
      set reserved_listing_id = null, reserved_at = null, updated_at = now()
      where seller_id = old.seller_id and reserved_listing_id = old.id and consumed_at is null;
    end if;
    perform pg_catalog.set_config('vikka.listing_fee_write', new.id::text, true);
    update public.listings
    set listing_fee_amount = 0,
        listing_fee_basis = null,
        listing_fee_status = 'unsubmitted',
        listing_fee_policy_version = 1,
        listing_fee_revision = listing_fee_revision + 1,
        listing_fee_confirmed_at = null,
        listing_fee_paid_at = null
    where id = new.id;
  end if;

  if old.status is distinct from 'approved' and new.status = 'approved'
     and new.listing_type in ('rent', 'sell', 'exchange')
     and new.listing_fee_status in ('free_published', 'legacy_exempt') then
    perform public.consume_listing_first_free_benefit(new.seller_id, new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.listings_listing_fee_lifecycle()
  from public, anon, authenticated;

drop trigger if exists listings_listing_fee_lifecycle on public.listings;
create trigger listings_listing_fee_lifecycle
after update or delete on public.listings
for each row execute function public.listings_listing_fee_lifecycle();

-- ===== Fresh review RPCs =====
-- The established moderation RPC returned void. Drop and recreate to change its
-- result shape to the approval state/fee snapshot consumed by the admin UI.
drop function if exists public.admin_approve_listing(uuid);
create function public.admin_approve_listing(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
  v_published_status text;
  v_fee_status text;
begin
  if v_uid is null or not exists (
    select 1 from public.user_roles ur where ur.user_id = v_uid and ur.role = 'admin'
  ) then
    raise exception 'Only admins can approve listings' using errcode = '42501';
  end if;

  select * into v_listing
  from public.listings l
  where l.id = p_listing_id and l.status = 'pending'
  for update;
  if not found then raise exception 'Listing not found or not pending approval'; end if;
  if v_listing.seller_id = v_uid then
    raise exception 'Admins cannot approve their own listings' using errcode = '42501';
  end if;

  if v_listing.listing_type = 'donate' or v_listing.listing_fee_status = 'donation' then
    v_published_status := 'approved';
    v_fee_status := 'donation';
  elsif v_listing.listing_fee_status = 'legacy_exempt'
        and v_listing.listing_fee_policy_version = 0 then
    v_published_status := 'approved';
    v_fee_status := 'legacy_exempt';
  elsif v_listing.listing_fee_status = 'free_reserved'
        and v_listing.listing_fee_amount = 0 then
    if not exists (
      select 1 from public.listing_fee_accounts a
      where a.seller_id = v_listing.seller_id
        and a.consumed_at is null
        and a.reserved_listing_id = v_listing.id
    ) then
      raise exception 'The first-free reservation is no longer available. Ask the owner to review and confirm the current fee.'
        using errcode = '22023', hint = 'listing_fee_confirmation_required';
    end if;
    v_published_status := 'approved';
    v_fee_status := 'free_published';
  elsif v_listing.listing_fee_status = 'fee_due'
        and v_listing.listing_fee_amount > 0
        and v_listing.listing_fee_currency = 'LKR' then
    v_published_status := 'awaiting_payment';
    v_fee_status := 'fee_due';
  else
    raise exception 'This listing has no valid fee confirmation and cannot be approved'
      using errcode = '22023';
  end if;

  update public.listings
  set status = v_published_status,
      listing_fee_status = v_fee_status,
      rejection_reason = null,
      deactivated_at = null
  where id = p_listing_id;

  insert into public.listing_moderation_log
    (listing_id, actor_id, previous_status, new_status, reason)
  values (p_listing_id, v_uid, 'pending', v_published_status, null);

  return jsonb_build_object(
    'listing_id', p_listing_id,
    'status', v_published_status,
    'listing_fee_status', v_fee_status,
    'listing_fee_amount', v_listing.listing_fee_amount,
    'listing_fee_currency', v_listing.listing_fee_currency
  );
end;
$$;
revoke all on function public.admin_approve_listing(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_approve_listing(uuid)
  to authenticated;

-- Admin-only fee data is included without changing the established RPC's
-- return type. The public and seller APIs never read another owner's fee.
create or replace function public.admin_list_pending_listings_with_fee()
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
  estimated_item_value numeric,
  listing_fee_amount numeric,
  listing_fee_basis numeric,
  listing_fee_currency text,
  listing_fee_status text,
  listing_fee_policy_version smallint,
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
    raise exception 'Only admins can review pending listings' using errcode = '42501';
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
         l.estimated_item_value,
         l.listing_fee_amount,
         l.listing_fee_basis,
         l.listing_fee_currency,
         l.listing_fee_status,
         l.listing_fee_policy_version,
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
revoke all on function public.admin_list_pending_listings_with_fee()
  from public, anon, authenticated;
grant execute on function public.admin_list_pending_listings_with_fee()
  to authenticated;

-- ===== Owner withdrawal and internal payment order lifecycle =====
create or replace function public.withdraw_listing_for_review(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
begin
  if v_uid is null then raise exception 'Please log in to withdraw a listing' using errcode = '42501'; end if;
  select * into v_listing from public.listings l
  where l.id = p_listing_id and l.seller_id = v_uid
  for update;
  if not found then raise exception 'Listing not found' using errcode = 'P0002'; end if;
  if v_listing.status not in ('pending', 'awaiting_payment') then
    raise exception 'Only a pending or approved-awaiting-payment listing can be withdrawn' using errcode = '22023';
  end if;
  update public.listings set status = 'draft' where id = p_listing_id;
  return jsonb_build_object('listing_id', p_listing_id, 'status', 'draft');
end;
$$;
revoke all on function public.withdraw_listing_for_review(uuid)
  from public, anon, service_role;
grant execute on function public.withdraw_listing_for_review(uuid)
  to authenticated;

create or replace function public.create_listing_fee_payment(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
  v_payment public.listing_fee_payments%rowtype;
  v_basis numeric;
  v_expected numeric;
begin
  if v_uid is null then raise exception 'Please log in to pay a listing fee' using errcode = '42501'; end if;
  select * into v_listing from public.listings l
  where l.id = p_listing_id and l.seller_id = v_uid
  for update;
  if not found then raise exception 'Listing not found' using errcode = 'P0002'; end if;
  if v_listing.status <> 'awaiting_payment' or v_listing.listing_fee_status <> 'fee_due' then
    raise exception 'This listing is not awaiting a listing-fee payment' using errcode = '22023';
  end if;
  v_basis := case
    when v_listing.listing_type in ('rent', 'sell') then v_listing.price
    when v_listing.listing_type = 'exchange' then v_listing.estimated_item_value
  end;
  v_expected := public.calculate_listing_fee(v_listing.listing_type, v_listing.price, v_listing.estimated_item_value);
  if v_basis is distinct from v_listing.listing_fee_basis
     or v_expected is distinct from v_listing.listing_fee_amount
     or v_listing.listing_fee_currency <> 'LKR' then
    raise exception 'The listing fee changed. Return to the listing form and resubmit for review.'
      using errcode = '22023';
  end if;

  select * into v_payment from public.listing_fee_payments p
  where p.listing_id = v_listing.id
    and p.fee_revision = v_listing.listing_fee_revision
    and p.status = 'pending'
  order by p.created_at desc
  limit 1
  for update;
  if not found then
    insert into public.listing_fee_payments
      (listing_id, seller_id, fee_revision, amount, currency, status)
    values
      (v_listing.id, v_uid, v_listing.listing_fee_revision,
       v_listing.listing_fee_amount, v_listing.listing_fee_currency, 'pending')
    returning * into v_payment;
  end if;
  return jsonb_build_object(
    'payment_id', v_payment.id,
    'listing_id', v_payment.listing_id,
    'amount', v_payment.amount,
    'currency', v_payment.currency,
    'fee_revision', v_payment.fee_revision,
    'status', v_payment.status
  );
end;
$$;
revoke all on function public.create_listing_fee_payment(uuid)
  from public, anon, service_role;
grant execute on function public.create_listing_fee_payment(uuid)
  to authenticated;

create or replace function public.cancel_listing_fee_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_payment public.listing_fee_payments%rowtype;
begin
  if v_uid is null then raise exception 'Please log in to cancel a listing-fee checkout' using errcode = '42501'; end if;
  select * into v_payment from public.listing_fee_payments p
  where p.id = p_payment_id and p.seller_id = v_uid
  for update;
  if not found then raise exception 'Payment attempt not found' using errcode = 'P0002'; end if;
  if v_payment.status = 'pending' then
    update public.listing_fee_payments
    set status = 'cancelled', failure_reason = 'Checkout was cancelled by the owner.', updated_at = now()
    where id = p_payment_id;
  end if;
  return jsonb_build_object('payment_id', p_payment_id, 'status', 'cancelled');
end;
$$;
revoke all on function public.cancel_listing_fee_payment(uuid)
  from public, anon, service_role;
grant execute on function public.cancel_listing_fee_payment(uuid)
  to authenticated;

create or replace function public.record_listing_fee_payment_event(
  p_payment_id uuid,
  p_provider text,
  p_provider_event_id text,
  p_provider_payment_id text,
  p_event_status text,
  p_amount numeric,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.listing_fee_payments%rowtype;
  v_listing public.listings%rowtype;
  v_existing public.listing_fee_payment_events%rowtype;
  v_result text;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'Only the verified payment webhook can record payment events' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_provider, '')), '') is null
     or nullif(btrim(coalesce(p_provider_event_id, '')), '') is null
     or p_event_status not in ('succeeded', 'failed', 'cancelled')
     or p_amount is null or p_amount <= 0
     or p_currency is null then
    raise exception 'Invalid listing-fee payment event' using errcode = '22023';
  end if;

  select * into v_existing from public.listing_fee_payment_events e
  where e.provider = p_provider and e.provider_event_id = p_provider_event_id;
  if found then
    return jsonb_build_object('payment_id', v_existing.payment_id, 'result', 'duplicate', 'event_status', v_existing.event_status);
  end if;

  select * into v_payment from public.listing_fee_payments p
  where p.id = p_payment_id
  for update;
  if not found then raise exception 'Listing-fee payment attempt not found' using errcode = 'P0002'; end if;
  select * into v_listing from public.listings l
  where l.id = v_payment.listing_id
  for update;
  if not found then raise exception 'The listing for this payment no longer exists' using errcode = 'P0002'; end if;

  insert into public.listing_fee_payment_events (
    payment_id, provider, provider_event_id, provider_payment_id,
    event_status, amount, currency, result
  ) values (
    p_payment_id, p_provider, p_provider_event_id, p_provider_payment_id,
    p_event_status, p_amount, p_currency, 'received'
  );

  if p_amount is distinct from v_payment.amount or p_currency is distinct from v_payment.currency then
    update public.listing_fee_payments
    set status = 'reconciliation_required',
        provider = p_provider,
        provider_payment_id = p_provider_payment_id,
        failure_reason = 'Provider amount or currency did not match the listing-fee order.',
        updated_at = now()
    where id = p_payment_id and status <> 'paid';
    update public.listing_fee_payment_events set result = 'mismatch'
    where provider = p_provider and provider_event_id = p_provider_event_id;
    return jsonb_build_object('payment_id', p_payment_id, 'result', 'mismatch', 'published', false);
  end if;

  if v_payment.status = 'paid' then
    update public.listing_fee_payment_events set result = 'duplicate'
    where provider = p_provider and provider_event_id = p_provider_event_id;
    return jsonb_build_object('payment_id', p_payment_id, 'result', 'duplicate', 'published', v_listing.status = 'approved');
  end if;

  if v_payment.status <> 'pending'
     or v_listing.status <> 'awaiting_payment'
     or v_listing.listing_fee_status <> 'fee_due'
     or v_listing.listing_fee_revision <> v_payment.fee_revision
     or v_listing.listing_fee_amount is distinct from v_payment.amount
     or v_listing.listing_fee_currency is distinct from v_payment.currency then
    if p_event_status = 'succeeded' then
      update public.listing_fee_payments
      set status = 'reconciliation_required', provider = p_provider,
          provider_payment_id = p_provider_payment_id,
          failure_reason = 'A successful provider event did not match the current listing revision; no publication was made.',
          updated_at = now()
      where id = p_payment_id and status <> 'paid';
      v_result := 'reconciliation_required';
    else
      v_result := 'stale';
    end if;
    update public.listing_fee_payment_events set result = v_result
    where provider = p_provider and provider_event_id = p_provider_event_id;
    return jsonb_build_object('payment_id', p_payment_id, 'result', v_result, 'published', false);
  end if;

  if p_event_status = 'failed' then
    update public.listing_fee_payments
    set status = 'failed', provider = p_provider, provider_payment_id = p_provider_payment_id,
        failure_reason = 'The payment provider reported a failed payment.', updated_at = now()
    where id = p_payment_id;
    v_result := 'failed';
  elsif p_event_status = 'cancelled' then
    update public.listing_fee_payments
    set status = 'cancelled', provider = p_provider, provider_payment_id = p_provider_payment_id,
        failure_reason = 'The payment provider reported a cancelled checkout.', updated_at = now()
    where id = p_payment_id;
    v_result := 'cancelled';
  else
    update public.listing_fee_payments
    set status = 'paid', provider = p_provider, provider_payment_id = p_provider_payment_id,
        failure_reason = null, updated_at = now(), verified_at = now()
    where id = p_payment_id;
    update public.listings
    set status = 'approved', listing_fee_status = 'paid', listing_fee_paid_at = now()
    where id = v_listing.id;
    v_result := 'paid';
  end if;

  update public.listing_fee_payment_events set result = v_result
  where provider = p_provider and provider_event_id = p_provider_event_id;
  return jsonb_build_object(
    'payment_id', p_payment_id, 'result', v_result,
    'published', p_event_status = 'succeeded'
  );
end;
$$;
revoke all on function public.record_listing_fee_payment_event(uuid, text, text, text, text, numeric, text)
  from public, anon, authenticated;
grant execute on function public.record_listing_fee_payment_event(uuid, text, text, text, text, numeric, text)
  to service_role;

-- ===== Keep owner edits from bypassing a paid fee and keep public review wording accurate =====
create or replace function public.notify_listing_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'awaiting_payment' and new.status = 'approved'
     and new.listing_fee_status = 'paid' then
    perform public.add_notification(
      new.seller_id, 'listing_approved', 'Listing fee verified',
      new.title || ' is now published after the listing fee was verified.', null, new.id
    );
  elsif old.status in ('pending', 'approved')
        and new.status in ('approved', 'awaiting_payment', 'rejected')
        and new.status is distinct from old.status then
    perform public.add_notification(
      new.seller_id,
      case when new.status = 'rejected' then 'listing_rejected' else 'listing_approved' end,
      case when new.status = 'rejected' then 'Listing changes requested' else 'Listing approved' end,
      case
        when new.status = 'awaiting_payment' then
          new.title || ' is approved. Pay the separate listing fee of Rs. ' ||
          to_char(new.listing_fee_amount, 'FM999,999,990.00') || ' LKR in My Listings to publish it.'
        when new.status = 'approved' then new.title || ' is now published.'
        else new.title || ': ' || coalesce(new.rejection_reason, 'Check My Listings for feedback.')
      end,
      null,
      new.id
    );
  end if;
  return new;
end;
$$;
revoke all on function public.notify_listing_decision()
  from public, anon, authenticated;

commit;
