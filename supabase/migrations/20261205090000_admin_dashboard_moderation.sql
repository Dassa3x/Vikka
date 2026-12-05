-- Admin dashboard, account moderation, account reports, categories/settings,
-- dispute evidence and searchable audit log.
--
-- Additive by design: existing profiles, roles, listings and transactions are
-- not rewritten. Account suspension is a separate moderation event stream and
-- gates only new listings / new requests; existing requests and aftercare stay
-- available to both participants.

begin;

-- ===== Publicly readable marketplace rules and backend-enforced limits =====
create table if not exists public.marketplace_settings (
  singleton boolean primary key default true check (singleton),
  marketplace_rules text not null,
  prohibited_items text not null,
  max_listing_photos integer not null default 3 check (max_listing_photos between 1 and 10),
  max_photo_bytes bigint not null default 8388608 check (max_photo_bytes between 1048576 and 52428800),
  max_title_chars integer not null default 120 check (max_title_chars between 3 and 300),
  max_description_chars integer not null default 2000 check (max_description_chars between 10 and 5000),
  max_price numeric(12,2) not null default 99999999.99 check (max_price between 1 and 9999999999.99),
  max_guarantee_options integer not null default 7 check (max_guarantee_options between 1 and 7),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete restrict
);

insert into public.marketplace_settings (
  singleton, marketplace_rules, prohibited_items,
  max_listing_photos, max_photo_bytes, max_title_chars,
  max_description_chars, max_price, max_guarantee_options
) values (
  true,
  'Use Vikka.lk respectfully and only for genuine campus transactions. Listings require admin approval. Users arrange payment and collection directly. Meet in a busy campus location, inspect items before completing an exchange, and keep contact details private until a request is accepted.',
  'Weapons, illegal drugs, stolen goods; student IDs, bank cards and fake documents; prescription medicine, alcohol, tobacco and counterfeit products.',
  3, 8388608, 120, 2000, 99999999.99, 7
) on conflict (singleton) do nothing;

-- Current hidden state is separate from listing content so the listing row,
-- transactions, reports, and all visibility history remain intact.
create table if not exists public.listing_visibility_state (
  listing_id uuid primary key,
  hidden_at timestamptz not null,
  hidden_by uuid not null references public.profiles(id) on delete restrict,
  hidden_reason text not null check (char_length(btrim(hidden_reason)) between 3 and 1000),
  restored_at timestamptz,
  restored_by uuid references public.profiles(id) on delete restrict,
  restore_reason text check (restore_reason is null or char_length(btrim(restore_reason)) between 3 and 1000),
  constraint listing_visibility_restore_fields check (
    (restored_at is null and restored_by is null and restore_reason is null)
    or (restored_at is not null and restored_by is not null and restore_reason is not null)
  )
);
alter table public.listing_visibility_state enable row level security;
revoke all on public.listing_visibility_state from anon, authenticated;
grant select on public.listing_visibility_state to authenticated;
create policy listing_visibility_state_read_admin
on public.listing_visibility_state
for select to authenticated using (public.is_admin());

alter table public.marketplace_settings enable row level security;
revoke all on public.marketplace_settings from public, anon, authenticated;

-- ===== Append-only admin audit log =====
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (char_length(btrim(action)) between 1 and 100),
  entity_type text not null check (char_length(btrim(entity_type)) between 1 and 60),
  entity_id text not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc, id desc);
create index if not exists admin_audit_log_entity_idx
  on public.admin_audit_log (entity_type, entity_id, created_at desc);
create index if not exists admin_audit_log_action_idx
  on public.admin_audit_log (action, created_at desc);

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;
grant select on public.admin_audit_log to authenticated;
create policy admin_audit_log_read_admin
on public.admin_audit_log
for select
to authenticated
using (public.is_admin());

create or replace function public.append_admin_audit(
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id text,
  p_reason text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_actor_id is null or nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'An actor and an audit reason are required'
      using errcode = '22023';
  end if;

  insert into public.admin_audit_log (
    actor_id, action, entity_type, entity_id, reason, metadata
  ) values (
    p_actor_id, p_action, p_entity_type, p_entity_id,
    btrim(p_reason), coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;
revoke all on function public.append_admin_audit(uuid, text, text, text, text, jsonb)
  from public, anon, authenticated;

create or replace function public.audit_listing_moderation_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action text;
  v_reason text;
begin
  v_action := case new.new_status
    when 'approved' then 'listing.approve'
    when 'rejected' then 'listing.reject'
    else 'listing.moderate'
  end;
  v_reason := coalesce(nullif(btrim(new.reason), ''), 'Approved after review');
  perform public.append_admin_audit(
    new.actor_id, v_action, 'listing', new.listing_id::text, v_reason,
    jsonb_build_object('previous_status', new.previous_status, 'new_status', new.new_status,
                       'moderation_log_id', new.id)
  );
  return new;
end;
$$;
revoke all on function public.audit_listing_moderation_action()
  from public, anon, authenticated;
drop trigger if exists listing_moderation_audit_log on public.listing_moderation_log;
create trigger listing_moderation_audit_log
after insert on public.listing_moderation_log
for each row execute function public.audit_listing_moderation_action();

create or replace function public.audit_listing_report_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'open' and new.status in ('resolved', 'dismissed') then
    perform public.append_admin_audit(
      new.resolved_by,
      'listing_report.' || new.status,
      'listing_report',
      new.id::text,
      coalesce(nullif(btrim(new.resolution_note), ''), 'Report marked ' || new.status),
      jsonb_build_object('listing_id', new.listing_id, 'reporter_id', new.reporter_id,
                         'reason', new.reason)
    );
  end if;
  return new;
end;
$$;
revoke all on function public.audit_listing_report_decision()
  from public, anon, authenticated;
drop trigger if exists listing_report_audit_log on public.listing_reports;
create trigger listing_report_audit_log
after update of status on public.listing_reports
for each row execute function public.audit_listing_report_decision();

create or replace function public.audit_listing_report_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.append_admin_audit(
    new.reporter_id, 'listing_report.submit', 'listing_report', new.id::text,
    coalesce(nullif(btrim(new.details), ''), 'Reported listing as ' || new.reason),
    jsonb_build_object('listing_id', new.listing_id, 'reason', new.reason)
  );
  return new;
end;
$$;
revoke all on function public.audit_listing_report_submission()
  from public, anon, authenticated;
create trigger listing_report_submission_audit_log
after insert on public.listing_reports
for each row execute function public.audit_listing_report_submission();

create or replace function public.audit_listing_deletion_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.append_admin_audit(
    new.actor_id, 'listing.delete', 'listing', new.listing_id::text,
    new.deletion_reason,
    jsonb_build_object('listing_title', new.listing_title, 'seller_id', new.seller_id,
                       'photo_count', cardinality(new.photo_storage_paths))
  );
  return new;
end;
$$;
revoke all on function public.audit_listing_deletion_action()
  from public, anon, authenticated;
drop trigger if exists listing_deletion_audit_log on public.listing_deletion_log;
create trigger listing_deletion_audit_log
after insert on public.listing_deletion_log
for each row execute function public.audit_listing_deletion_action();

create or replace function public.audit_listing_photo_cleanup_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.storage_cleanup_completed_at is null and new.storage_cleanup_completed_at is not null then
    perform public.append_admin_audit(
      (select auth.uid()), 'listing.photo_cleanup', 'listing', new.listing_id::text,
      'Authorized listing photo cleanup completed', '{}'::jsonb
    );
  end if;
  return new;
end;
$$;
revoke all on function public.audit_listing_photo_cleanup_action()
  from public, anon, authenticated;
drop trigger if exists listing_photo_cleanup_audit_log on public.listing_deletion_log;
create trigger listing_photo_cleanup_audit_log
after update of storage_cleanup_completed_at on public.listing_deletion_log
for each row execute function public.audit_listing_photo_cleanup_action();

-- ===== Account warnings / suspensions =====
create table if not exists public.user_moderation_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (action in ('warning', 'suspended', 'restored')),
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists user_moderation_actions_user_idx
  on public.user_moderation_actions (user_id, created_at desc, id desc);
create index if not exists user_moderation_actions_actor_idx
  on public.user_moderation_actions (actor_id, created_at desc);

alter table public.user_moderation_actions enable row level security;
revoke all on public.user_moderation_actions from anon, authenticated;
grant select on public.user_moderation_actions to authenticated;
create policy user_moderation_actions_read_subject_or_admin
on public.user_moderation_actions
for select
to authenticated
using (user_id = (select auth.uid()) or public.is_admin());

create or replace function public.is_account_suspended(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select a.action = 'suspended'
    from public.user_moderation_actions a
    where a.user_id = p_user_id
      and a.action in ('suspended', 'restored')
    order by a.created_at desc, a.id desc
    limit 1
  ), false);
$$;
revoke all on function public.is_account_suspended(uuid)
  from public, anon, authenticated;

create or replace function public.current_user_is_suspended()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_account_suspended((select auth.uid()));
$$;
revoke all on function public.current_user_is_suspended()
  from public, anon;
grant execute on function public.current_user_is_suspended()
  to authenticated;

create or replace function public.my_moderation_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_suspended boolean;
  v_suspension jsonb;
  v_warnings jsonb;
begin
  if v_uid is null then
    raise exception 'You must be logged in to view account moderation status'
      using errcode = '42501';
  end if;

  v_suspended := public.is_account_suspended(v_uid);
  if v_suspended then
    select jsonb_build_object('reason', a.reason, 'created_at', a.created_at)
      into v_suspension
    from public.user_moderation_actions a
    where a.user_id = v_uid and a.action = 'suspended'
    order by a.created_at desc, a.id desc limit 1;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', warning.id, 'reason', warning.reason, 'created_at', warning.created_at
  ) order by warning.created_at desc), '[]'::jsonb)
    into v_warnings
  from (
    select a.id, a.reason, a.created_at
    from public.user_moderation_actions a
    where a.user_id = v_uid and a.action = 'warning'
    order by a.created_at desc, a.id desc
    limit 20
  ) warning;

  return jsonb_build_object(
    'suspended', v_suspended,
    'suspension', coalesce(v_suspension, 'null'::jsonb),
    'warnings', v_warnings
  );
end;
$$;
revoke all on function public.my_moderation_status()
  from public, anon, authenticated;
grant execute on function public.my_moderation_status()
  to authenticated;

create or replace function public.admin_search_users(p_query text)
returns table (
  user_id uuid,
  full_name text,
  email text,
  role text,
  email_confirmed boolean,
  account_created_at timestamptz,
  last_sign_in_at timestamptz,
  suspended boolean,
  suspension_reason text,
  warning_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := btrim(coalesce(p_query, ''));
begin
  if not public.is_admin() then
    raise exception 'Only admins can search accounts'
      using errcode = '42501';
  end if;
  if char_length(v_query) < 2 or char_length(v_query) > 160 then
    raise exception 'Enter at least 2 characters to search users'
      using errcode = '22023';
  end if;

  return query
  select u.id,
         coalesce(nullif(btrim(p.full_name), ''),
                  nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data->>'name'), ''), 'Unknown'),
         coalesce(u.email::text, ''),
         coalesce(ur.role, 'buyer'),
         u.email_confirmed_at is not null,
         u.created_at,
         u.last_sign_in_at,
         public.is_account_suspended(u.id),
         case when public.is_account_suspended(u.id) then (
           select a.reason from public.user_moderation_actions a
           where a.user_id = u.id and a.action = 'suspended'
           order by a.created_at desc, a.id desc limit 1
         ) end,
         (select count(*) from public.user_moderation_actions a
          where a.user_id = u.id and a.action = 'warning')
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.user_roles ur on ur.user_id = u.id
  where u.email ilike '%' || v_query || '%'
     or p.full_name ilike '%' || v_query || '%'
     or u.raw_user_meta_data->>'full_name' ilike '%' || v_query || '%'
     or u.raw_user_meta_data->>'name' ilike '%' || v_query || '%'
  order by coalesce(nullif(btrim(p.full_name), ''), u.email), u.created_at desc
  limit 50;
end;
$$;
revoke all on function public.admin_search_users(text)
  from public, anon, authenticated;
grant execute on function public.admin_search_users(text)
  to authenticated;

create or replace function public.admin_moderate_user(
  p_user_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_role text;
  v_suspended boolean;
  v_action public.user_moderation_actions%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can moderate accounts'
      using errcode = '42501';
  end if;
  if p_action not in ('warning', 'suspended', 'restored') then
    raise exception 'Choose warning, suspended or restored'
      using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'Enter a moderation reason of 3 to 1000 characters'
      using errcode = '22023';
  end if;
  if p_user_id = v_actor then
    raise exception 'Admins cannot moderate their own account'
      using errcode = '42501';
  end if;

  select ur.role into v_role from public.user_roles ur where ur.user_id = p_user_id;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'User not found'
      using errcode = 'P0002';
  end if;
  if v_role = 'admin' then
    raise exception 'Administrator accounts cannot be suspended or moderated here'
      using errcode = '42501';
  end if;

  v_suspended := public.is_account_suspended(p_user_id);
  if p_action = 'suspended' and v_suspended then
    raise exception 'This account is already suspended'
      using errcode = '22023';
  elsif p_action = 'restored' and not v_suspended then
    raise exception 'This account does not have a current suspension'
      using errcode = '22023';
  end if;

  insert into public.user_moderation_actions (user_id, actor_id, action, reason)
  values (p_user_id, v_actor, p_action, v_reason)
  returning * into v_action;

  perform public.append_admin_audit(
    v_actor, 'user.' || p_action, 'user', p_user_id::text, v_reason,
    jsonb_build_object('moderation_action_id', v_action.id)
  );

  return jsonb_build_object(
    'id', v_action.id,
    'user_id', v_action.user_id,
    'action', v_action.action,
    'reason', v_action.reason,
    'created_at', v_action.created_at,
    'suspended', public.is_account_suspended(p_user_id)
  );
end;
$$;
revoke all on function public.admin_moderate_user(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_moderate_user(uuid, text, text)
  to authenticated;

create or replace function public.admin_list_user_moderation_actions(p_user_id uuid)
returns table (
  id uuid, user_id uuid, actor_id uuid, actor_name text,
  action text, reason text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Only admins can review account history' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  return query
  select a.id, a.user_id, a.actor_id,
         coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
                  nullif(btrim(u.email), ''), 'Unknown'),
         a.action, a.reason, a.created_at
  from public.user_moderation_actions a
  left join public.profiles p on p.id = a.actor_id
  left join auth.users u on u.id = a.actor_id
  where a.user_id = p_user_id
  order by a.created_at desc, a.id desc;
end;
$$;
revoke all on function public.admin_list_user_moderation_actions(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_list_user_moderation_actions(uuid)
  to authenticated;

-- New listing creation / resubmission is blocked when suspended. Existing
-- transactions and request aftercare continue to use require_marketplace_access
-- without a suspension gate.
create or replace function public.listings_enforce_owner_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_content_changed boolean := false;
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
    if public.is_account_suspended(v_uid) then
      raise exception 'Your account is suspended. You cannot create new listings.'
        using errcode = '42501', hint = 'account_suspended';
    end if;
    new.deactivated_at := null;
    v_check_limits := true;
  else
    if new.seller_id <> old.seller_id then
      raise exception 'The owner of a listing cannot be changed'
        using errcode = '42501';
    end if;
    -- Admin RPCs update listings owned by other accounts. Preserve those
    -- paths, while all owner-originated changes are checked below.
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
      or new.price_period is distinct from old.price_period
      or new.location is distinct from old.location
      or new.condition is distinct from old.condition
      or new.guarantee_options is distinct from old.guarantee_options
      or new.guarantee_options_explicit is distinct from old.guarantee_options_explicit;

    if exists (
      select 1 from public.listing_visibility_state s
      where s.listing_id = old.id and s.restored_at is null
    ) and (v_content_changed or new.status is distinct from old.status) then
      raise exception 'Only an admin can change a listing hidden for moderation'
        using errcode = '42501';
    end if;

    if new.status = 'rejected' and old.status <> 'rejected' then
      raise exception 'Only admins can reject listings'
        using errcode = '42501';
    end if;

    if (v_content_changed or (new.status = 'pending' and old.status <> 'pending'))
       and new.status = 'pending'
       and public.is_account_suspended(v_uid) then
      raise exception 'Your account is suspended. You cannot submit new listings for review.'
        using errcode = '42501', hint = 'account_suspended';
    end if;

    if new.status = 'approved' then
      if old.status <> 'approved' then
        raise exception 'Only admins can approve listings'
          using errcode = '42501';
      end if;
      if v_content_changed then new.status := 'pending'; end if;
    end if;

    if not (
      (old.status = 'draft' and new.status in ('draft', 'pending'))
      or (old.status = 'pending' and new.status in ('pending', 'draft'))
      or (old.status = 'rejected' and new.status in ('rejected', 'draft', 'pending'))
      or (old.status = 'approved' and new.status in ('approved', 'pending', 'deactivated'))
      or (old.status = 'deactivated' and new.status in ('deactivated', 'pending'))
      -- Request-lifecycle RPCs may move a sold listing into this terminal
      -- history state. Authenticated sellers cannot set it through RLS.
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

    v_check_limits := v_content_changed
      or (new.status in ('pending', 'approved') and new.status <> old.status);
  end if;

  if v_check_limits then
    select s.max_title_chars, s.max_description_chars,
           s.max_price, s.max_guarantee_options
      into v_max_title, v_max_description, v_max_price, v_max_guarantees
    from public.marketplace_settings s where s.singleton = true;

    if char_length(coalesce(new.title, '')) > v_max_title then
      raise exception 'Listing title must be % characters or fewer', v_max_title
        using errcode = '22023';
    end if;
    if char_length(coalesce(new.description, '')) > v_max_description then
      raise exception 'Listing description must be % characters or fewer', v_max_description
        using errcode = '22023';
    end if;
    if new.price is not null and new.price > v_max_price then
      raise exception 'Listing price exceeds the current maximum'
        using errcode = '22023';
    end if;
    if coalesce(cardinality(array_remove(new.guarantee_options, '')), 0) > v_max_guarantees then
      raise exception 'A listing can have at most % guarantee options', v_max_guarantees
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.listings_enforce_owner_rules()
  from public, anon, authenticated;

-- Server-side photo count limit follows the current settings row.
create or replace function public.enforce_listing_image_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_count integer;
  max_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.listing_id::text, 0));
  select count(*) into existing_count from public.listing_images where listing_id = new.listing_id;
  select max_listing_photos into max_count from public.marketplace_settings where singleton = true;
  if existing_count >= coalesce(max_count, 3) then
    raise exception 'A listing can have at most % images', coalesce(max_count, 3);
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_listing_image_limit()
  from public, anon, authenticated;

-- The optional pre-existing role/eligibility trigger stays intact. A second
-- trigger adds only the suspension rule for new listing images.
create or replace function public.block_suspended_listing_photo_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.role()), '') in ('anon', 'authenticated')
     and public.is_account_suspended((select auth.uid())) then
    raise exception 'Your account is suspended. You cannot add new listing photos.'
      using errcode = '42501', hint = 'account_suspended';
  end if;
  return new;
end;
$$;
revoke all on function public.block_suspended_listing_photo_insert()
  from public, anon, authenticated;
drop trigger if exists listing_images_block_suspended_insert on public.listing_images;
create trigger listing_images_block_suspended_insert
before insert on public.listing_images
for each row execute function public.block_suspended_listing_photo_insert();

-- A restrictive Storage policy composes with existing path ownership and
-- eligibility policies without widening access to any bucket.
drop policy if exists listing_storage_block_suspended_insert on storage.objects;
create policy listing_storage_block_suspended_insert
on storage.objects
as restrictive
for insert
to authenticated
with check (
  bucket_id is distinct from 'listing-review'
  or not public.current_user_is_suspended()
);

-- The final public request RPC includes displayed rental-agreement details.
-- Suspension is checked here, at the new-request boundary only. Do not put
-- this rule in require_marketplace_access: that shared helper also guards
-- cancellation, handover, return and transaction-issue actions.
create or replace function public.submit_request(
  p_listing_id uuid,
  p_start_date date,
  p_end_date date,
  p_message text,
  p_selected_guarantee text,
  p_agreement_accepted boolean,
  p_agreement_version text,
  p_agreement_details jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listings%rowtype;
  expected jsonb;
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be logged in to send a request'
      using errcode = '42501';
  end if;
  if public.is_account_suspended(v_uid) then
    raise exception 'Your account is suspended. You cannot send new marketplace requests.'
      using errcode = '42501', hint = 'account_suspended';
  end if;

  select * into l from public.listings where id = p_listing_id for share;
  if l.listing_type = 'rent' then
    expected := jsonb_build_object(
      'item', l.title,
      'pickup_date', p_start_date,
      'return_date', p_end_date,
      'guarantee', nullif(btrim(p_selected_guarantee), ''),
      'daily_price', l.price,
      'total', l.price * (p_end_date - p_start_date)
    );
    if p_agreement_details is distinct from expected then
      raise exception 'The rental details changed. Reload the listing and review the agreement again.'
        using errcode = '22023';
    end if;
  end if;

  return public.submit_request(
    p_listing_id, p_start_date, p_end_date, p_message,
    p_selected_guarantee, p_agreement_accepted, p_agreement_version
  );
end;
$$;
revoke all on function public.submit_request(uuid, date, date, text)
  from public, anon, authenticated;
revoke all on function public.submit_request(uuid, date, date, text, text)
  from public, anon, authenticated;
revoke all on function public.submit_request(uuid, date, date, text, text, boolean, text)
  from public, anon, authenticated;
revoke all on function public.submit_request(uuid, date, date, text, text, boolean, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.submit_request(uuid, date, date, text, text, boolean, text, jsonb)
  to authenticated;

-- ===== New account reports =====
create table if not exists public.account_reports (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null references public.profiles(id) on delete restrict,
  reporter_id uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (reason in ('harassment', 'scam', 'impersonation', 'unsafe', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete restrict,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  constraint account_reports_resolution_fields check (
    (status = 'open' and resolved_at is null and resolved_by is null and resolution_note is null)
    or (status in ('resolved', 'dismissed') and resolved_at is not null and resolved_by is not null)
  )
);

create index if not exists account_reports_status_idx on public.account_reports (status, created_at desc);
create index if not exists account_reports_target_idx on public.account_reports (target_user_id, created_at desc);
create unique index if not exists account_reports_one_open_per_reporter_idx
  on public.account_reports (target_user_id, reporter_id) where status = 'open';

alter table public.account_reports enable row level security;
revoke all on public.account_reports from anon, authenticated;
grant select on public.account_reports to authenticated;
create policy account_reports_read_reporter_or_admin
on public.account_reports
for select
to authenticated
using (reporter_id = (select auth.uid()) or public.is_admin());

create or replace function public.audit_account_report_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.append_admin_audit(
    new.reporter_id, 'account_report.submit', 'account_report', new.id::text,
    coalesce(nullif(btrim(new.details), ''), 'Reported account as ' || new.reason),
    jsonb_build_object('target_user_id', new.target_user_id, 'reason', new.reason)
  );
  return new;
end;
$$;
revoke all on function public.audit_account_report_submission()
  from public, anon, authenticated;
create trigger account_report_submission_audit_log
after insert on public.account_reports
for each row execute function public.audit_account_report_submission();

create or replace function public.submit_account_report(
  p_target_user_id uuid,
  p_reason text,
  p_details text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_report public.account_reports%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to report an account'
      using errcode = '42501';
  end if;
  if p_target_user_id = v_uid then
    raise exception 'You cannot report your own account'
      using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_target_user_id) then
    raise exception 'Account not found'
      using errcode = 'P0002';
  end if;
  if p_reason is null or p_reason not in ('harassment', 'scam', 'impersonation', 'unsafe', 'other') then
    raise exception 'Choose a reason for the account report'
      using errcode = '22023';
  end if;
  if v_details is not null and char_length(v_details) > 1000 then
    raise exception 'The report details must be 1000 characters or fewer'
      using errcode = '22023';
  end if;

  insert into public.account_reports (target_user_id, reporter_id, reason, details)
  values (p_target_user_id, v_uid, p_reason, v_details)
  returning * into v_report;
  return jsonb_build_object('id', v_report.id, 'status', v_report.status, 'created_at', v_report.created_at);
exception when unique_violation then
  raise exception 'You already have an open report for this account'
    using errcode = '23505';
end;
$$;
revoke all on function public.submit_account_report(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_account_report(uuid, text, text)
  to authenticated;

create or replace function public.admin_list_account_reports(p_status text default 'open')
returns table (
  id uuid,
  target_user_id uuid,
  target_name text,
  target_email text,
  reporter_id uuid,
  reporter_name text,
  reason text,
  details text,
  status text,
  created_at timestamptz,
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see account reports'
      using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('open', 'resolved', 'dismissed', 'all') then
    raise exception 'Status must be open, resolved, dismissed or all'
      using errcode = '22023';
  end if;

  return query
  select r.id, r.target_user_id,
         coalesce(nullif(btrim(pt.full_name), ''), nullif(btrim(ut.raw_user_meta_data->>'full_name'), ''),
                  nullif(btrim(ut.raw_user_meta_data->>'name'), ''), 'Unknown'),
         coalesce(ut.email::text, ''), r.reporter_id,
         coalesce(nullif(btrim(pr.full_name), ''), nullif(btrim(ur.raw_user_meta_data->>'full_name'), ''),
                  nullif(btrim(ur.raw_user_meta_data->>'name'), ''), 'Unknown'),
         r.reason, r.details, r.status, r.created_at, r.resolved_at, r.resolved_by, r.resolution_note
  from public.account_reports r
  left join public.profiles pt on pt.id = r.target_user_id
  left join auth.users ut on ut.id = r.target_user_id
  left join public.profiles pr on pr.id = r.reporter_id
  left join auth.users ur on ur.id = r.reporter_id
  where p_status = 'all' or r.status = p_status
  order by r.created_at desc;
end;
$$;
revoke all on function public.admin_list_account_reports(text)
  from public, anon, authenticated;
grant execute on function public.admin_list_account_reports(text)
  to authenticated;

create or replace function public.audit_account_report_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'open' and new.status in ('resolved', 'dismissed') then
    perform public.append_admin_audit(
      new.resolved_by, 'account_report.' || new.status, 'account_report', new.id::text,
      coalesce(nullif(btrim(new.resolution_note), ''), 'Report marked ' || new.status),
      jsonb_build_object('target_user_id', new.target_user_id, 'reporter_id', new.reporter_id,
                         'reason', new.reason)
    );
  end if;
  return new;
end;
$$;
revoke all on function public.audit_account_report_decision()
  from public, anon, authenticated;
create trigger account_report_audit_log
after update of status on public.account_reports
for each row execute function public.audit_account_report_decision();

create or replace function public.admin_resolve_account_report(
  p_report_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_report public.account_reports%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only admins can close account reports'
      using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('resolved', 'dismissed') then
    raise exception 'Decision must be resolved or dismissed'
      using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'The resolution note must be 1000 characters or fewer'
      using errcode = '22023';
  end if;
  if v_note is null or char_length(v_note) < 3 then
    raise exception 'A resolution reason of 3 to 1000 characters is required'
      using errcode = '22023';
  end if;

  select * into v_report from public.account_reports where id = p_report_id for update;
  if not found then raise exception 'Account report not found' using errcode = 'P0002'; end if;
  if v_report.status = p_decision then
    return jsonb_build_object('id', v_report.id, 'status', v_report.status, 'resolved_at', v_report.resolved_at);
  end if;
  if v_report.status <> 'open' then
    raise exception 'This account report has already been closed' using errcode = '22023';
  end if;

  update public.account_reports
  set status = p_decision, resolved_at = now(), resolved_by = v_uid, resolution_note = v_note
  where id = p_report_id returning * into v_report;
  return jsonb_build_object('id', v_report.id, 'status', v_report.status, 'resolved_at', v_report.resolved_at);
end;
$$;
revoke all on function public.admin_resolve_account_report(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_resolve_account_report(uuid, text, text)
  to authenticated;

-- ===== Admin-only listing visibility state (hide / restore) =====
create or replace function public.is_listing_hidden_for_moderation(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.listing_visibility_state s
                 where s.listing_id = p_listing_id and s.restored_at is null);
$$;
revoke all on function public.is_listing_hidden_for_moderation(uuid)
  from public;
grant execute on function public.is_listing_hidden_for_moderation(uuid)
  to anon, authenticated;

-- Defense in depth: hidden listings are not readable by public policies even
-- if a future status update accidentally sets the row back to approved.
drop policy if exists "listings_read_approved_or_own" on public.listings;
create policy "listings_read_approved_or_own"
on public.listings
for select to anon, authenticated
using (
  seller_id = (select auth.uid())
  or (status = 'approved' and not public.is_listing_hidden_for_moderation(id))
);

create or replace function public.admin_hide_listing(p_listing_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_admin() then
    raise exception 'Only admins can hide published listings'
      using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'A hide reason of 3 to 1000 characters is required'
      using errcode = '22023';
  end if;
  select * into v_listing from public.listings where id = p_listing_id for update;
  if not found then raise exception 'Listing not found' using errcode = 'P0002'; end if;
  if v_listing.seller_id = v_uid then
    raise exception 'Admins cannot hide their own listings' using errcode = '42501';
  end if;
  if v_listing.status <> 'approved' then
    raise exception 'Only a published listing can be hidden' using errcode = '22023';
  end if;

  insert into public.listing_visibility_state (listing_id, hidden_at, hidden_by, hidden_reason)
  values (v_listing.id, now(), v_uid, v_reason)
  on conflict (listing_id) do update set
    hidden_at = excluded.hidden_at, hidden_by = excluded.hidden_by,
    hidden_reason = excluded.hidden_reason, restored_at = null,
    restored_by = null, restore_reason = null;

  update public.listings set status = 'deactivated', deactivated_at = now()
  where id = v_listing.id;

  perform public.append_admin_audit(
    v_uid, 'listing.hide', 'listing', v_listing.id::text, v_reason,
    jsonb_build_object('title', v_listing.title, 'seller_id', v_listing.seller_id,
                       'previous_status', v_listing.status)
  );
  return jsonb_build_object('listing_id', v_listing.id, 'status', 'deactivated', 'reason', v_reason);
end;
$$;
revoke all on function public.admin_hide_listing(uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_hide_listing(uuid, text)
  to authenticated;

create or replace function public.admin_restore_hidden_listing(p_listing_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_listing public.listings%rowtype;
  v_state public.listing_visibility_state%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_admin() then
    raise exception 'Only admins can restore hidden listings'
      using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'A restore reason of 3 to 1000 characters is required'
      using errcode = '22023';
  end if;
  select * into v_listing from public.listings where id = p_listing_id for update;
  if not found then raise exception 'Listing not found' using errcode = 'P0002'; end if;
  if v_listing.seller_id = v_uid then
    raise exception 'Admins cannot restore their own listings' using errcode = '42501';
  end if;
  select * into v_state from public.listing_visibility_state
  where listing_id = p_listing_id and restored_at is null for update;
  if not found or v_listing.status <> 'deactivated' then
    raise exception 'This listing is not hidden for moderation' using errcode = '22023';
  end if;

  update public.listings set status = 'approved', deactivated_at = null
  where id = p_listing_id;
  update public.listing_visibility_state
  set restored_at = now(), restored_by = v_uid, restore_reason = v_reason
  where listing_id = p_listing_id;

  perform public.append_admin_audit(
    v_uid, 'listing.restore', 'listing', p_listing_id::text, v_reason,
    jsonb_build_object('title', v_listing.title, 'seller_id', v_listing.seller_id,
                       'previous_hidden_reason', v_state.hidden_reason)
  );
  return jsonb_build_object('listing_id', p_listing_id, 'status', 'approved', 'reason', v_reason);
end;
$$;
revoke all on function public.admin_restore_hidden_listing(uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_restore_hidden_listing(uuid, text)
  to authenticated;

create or replace function public.admin_list_published_listings()
returns table (
  id uuid, title text, description text, listing_type text, price numeric,
  price_period text, location text, condition text, category_name text,
  seller_id uuid, seller_name text, created_at timestamptz, photo_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Only admins can review published listings' using errcode = '42501'; end if;
  return query
  select l.id, l.title, l.description, l.listing_type, l.price, l.price_period,
         l.location, l.condition, c.name, l.seller_id,
         coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), 'Unknown'),
         l.created_at,
         (select count(*)::integer from public.listing_images i where i.listing_id = l.id)
  from public.listings l
  left join public.categories c on c.id = l.category_id
  left join public.profiles p on p.id = l.seller_id
  left join auth.users u on u.id = l.seller_id
  where l.status = 'approved' and not public.is_listing_hidden_for_moderation(l.id)
  order by l.created_at desc;
end;
$$;
revoke all on function public.admin_list_published_listings()
  from public, anon, authenticated;
grant execute on function public.admin_list_published_listings()
  to authenticated;

create or replace function public.admin_list_hidden_listings()
returns table (
  id uuid, title text, description text, listing_type text, price numeric,
  price_period text, location text, condition text, category_name text,
  seller_id uuid, seller_name text, hidden_at timestamptz, hidden_by uuid,
  hidden_reason text, photo_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Only admins can review hidden listings' using errcode = '42501'; end if;
  return query
  select l.id, l.title, l.description, l.listing_type, l.price, l.price_period,
         l.location, l.condition, c.name, l.seller_id,
         coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), 'Unknown'),
         s.hidden_at, s.hidden_by, s.hidden_reason,
         (select count(*)::integer from public.listing_images i where i.listing_id = l.id)
  from public.listing_visibility_state s
  join public.listings l on l.id = s.listing_id
  left join public.categories c on c.id = l.category_id
  left join public.profiles p on p.id = l.seller_id
  left join auth.users u on u.id = l.seller_id
  where s.restored_at is null and l.status = 'deactivated'
  order by s.hidden_at desc;
end;
$$;
revoke all on function public.admin_list_hidden_listings()
  from public, anon, authenticated;
grant execute on function public.admin_list_hidden_listings()
  to authenticated;

-- ===== Categories are managed through audited RPCs; deactivation is soft =====
create policy categories_read_admin_all
on public.categories
for select to authenticated
using (public.is_admin());

create or replace function public.admin_list_categories()
returns table (id bigint, name text, slug text, is_active boolean, requires_condition boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can manage categories' using errcode = '42501'; end if;
  return query select c.id, c.name, c.slug, c.is_active, c.requires_condition, c.created_at
    from public.categories c order by c.name, c.id;
end;
$$;
revoke all on function public.admin_list_categories() from public, anon, authenticated;
grant execute on function public.admin_list_categories() to authenticated;

create or replace function public.admin_save_category(
  p_category_id bigint,
  p_name text,
  p_slug text,
  p_requires_condition boolean,
  p_is_active boolean,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text := lower(regexp_replace(btrim(coalesce(p_slug, '')), '[^a-zA-Z0-9]+', '-', 'g'));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old public.categories%rowtype;
  v_new public.categories%rowtype;
  v_action text;
begin
  if not public.is_admin() then raise exception 'Only admins can manage categories' using errcode = '42501'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'Category name must be 2 to 80 characters' using errcode = '22023';
  end if;
  if char_length(v_slug) < 2 or char_length(v_slug) > 80 or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'Enter a category slug using letters, numbers and hyphens' using errcode = '22023';
  end if;
  if p_requires_condition is null or p_is_active is null then
    raise exception 'Choose category condition and active settings' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'A category-change reason of 3 to 1000 characters is required' using errcode = '22023';
  end if;

  if p_category_id is null then
    insert into public.categories (name, slug, requires_condition, is_active)
    values (v_name, v_slug, p_requires_condition, p_is_active)
    returning * into v_new;
    v_action := 'category.create';
  else
    select * into v_old from public.categories where id = p_category_id for update;
    if not found then raise exception 'Category not found' using errcode = 'P0002'; end if;
    update public.categories
    set name = v_name, slug = v_slug, requires_condition = p_requires_condition, is_active = p_is_active
    where id = p_category_id returning * into v_new;
    v_action := case
      when v_old.is_active is distinct from v_new.is_active and v_new.is_active then 'category.activate'
      when v_old.is_active is distinct from v_new.is_active and not v_new.is_active then 'category.deactivate'
      else 'category.update'
    end;
  end if;

  perform public.append_admin_audit(
    v_uid, v_action, 'category', v_new.id::text, v_reason,
    jsonb_build_object('previous', case when p_category_id is null then null else to_jsonb(v_old) end,
                       'current', to_jsonb(v_new))
  );
  return jsonb_build_object('id', v_new.id, 'name', v_new.name, 'slug', v_new.slug,
                            'is_active', v_new.is_active, 'requires_condition', v_new.requires_condition);
exception when unique_violation then
  raise exception 'A category with this slug already exists' using errcode = '23505';
end;
$$;
revoke all on function public.admin_save_category(bigint, text, text, boolean, boolean, text)
  from public, anon, authenticated;
grant execute on function public.admin_save_category(bigint, text, text, boolean, boolean, text)
  to authenticated;

-- ===== Marketplace rules/settings =====
create or replace function public.get_marketplace_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'marketplace_rules', s.marketplace_rules,
    'prohibited_items', s.prohibited_items,
    'limits', jsonb_build_object(
      'max_listing_photos', s.max_listing_photos,
      'max_photo_bytes', s.max_photo_bytes,
      'max_title_chars', s.max_title_chars,
      'max_description_chars', s.max_description_chars,
      'max_price', s.max_price,
      'max_guarantee_options', s.max_guarantee_options
    ),
    'updated_at', s.updated_at
  )
  from public.marketplace_settings s where s.singleton = true;
$$;
revoke all on function public.get_marketplace_settings() from public;
grant execute on function public.get_marketplace_settings() to anon, authenticated;

create or replace function public.admin_update_marketplace_settings(
  p_marketplace_rules text,
  p_prohibited_items text,
  p_max_listing_photos integer,
  p_max_photo_bytes bigint,
  p_max_title_chars integer,
  p_max_description_chars integer,
  p_max_price numeric,
  p_max_guarantee_options integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old public.marketplace_settings%rowtype;
  v_new public.marketplace_settings%rowtype;
begin
  if not public.is_admin() then raise exception 'Only admins can change marketplace settings' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_marketplace_rules, ''))) < 10 or char_length(p_marketplace_rules) > 5000 then
    raise exception 'Marketplace rules must be 10 to 5000 characters' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_prohibited_items, ''))) < 3 or char_length(p_prohibited_items) > 5000 then
    raise exception 'The prohibited-item list must be 3 to 5000 characters' using errcode = '22023';
  end if;
  if p_max_listing_photos not between 1 and 10 then raise exception 'Photo limit must be between 1 and 10' using errcode = '22023'; end if;
  if p_max_photo_bytes not between 1048576 and 52428800 then raise exception 'Photo size limit must be between 1 and 50 MB' using errcode = '22023'; end if;
  if p_max_title_chars not between 3 and 300 then raise exception 'Title limit must be between 3 and 300 characters' using errcode = '22023'; end if;
  if p_max_description_chars not between 10 and 5000 then raise exception 'Description limit must be between 10 and 5000 characters' using errcode = '22023'; end if;
  if p_max_price not between 1 and 9999999999.99 then raise exception 'Price limit is outside the supported range' using errcode = '22023'; end if;
  if p_max_guarantee_options not between 1 and 7 then raise exception 'Guarantee-option limit must be between 1 and 7' using errcode = '22023'; end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then raise exception 'A settings-change reason of 3 to 1000 characters is required' using errcode = '22023'; end if;

  select * into v_old from public.marketplace_settings where singleton = true for update;
  update public.marketplace_settings
  set marketplace_rules = btrim(p_marketplace_rules),
      prohibited_items = btrim(p_prohibited_items),
      max_listing_photos = p_max_listing_photos,
      max_photo_bytes = p_max_photo_bytes,
      max_title_chars = p_max_title_chars,
      max_description_chars = p_max_description_chars,
      max_price = p_max_price,
      max_guarantee_options = p_max_guarantee_options,
      updated_at = now(), updated_by = v_uid
  where singleton = true returning * into v_new;

  update storage.buckets set file_size_limit = p_max_photo_bytes where id = 'listing-review';
  if not found then raise exception 'The private listing-photo bucket is missing' using errcode = 'P0002'; end if;

  perform public.append_admin_audit(
    v_uid, 'settings.update', 'settings', 'marketplace', v_reason,
    jsonb_build_object('before', to_jsonb(v_old), 'after', to_jsonb(v_new))
  );
  return public.get_marketplace_settings();
end;
$$;
revoke all on function public.admin_update_marketplace_settings(text, text, integer, bigint, integer, integer, numeric, integer, text)
  from public, anon, authenticated;
grant execute on function public.admin_update_marketplace_settings(text, text, integer, bigint, integer, integer, numeric, integer, text)
  to authenticated;

-- ===== Enforce configurable limits =====
-- The owner-write trigger above enforces title, description, price and
-- guarantee limits only when a new listing is inserted or its content is
-- changed/resubmitted. The existing listing_images_limit_trigger now reads
-- max_listing_photos from the settings row. This avoids retroactively blocking
-- admin decisions on legacy listings after a limit change.
drop trigger if exists listings_admin_limits on public.listings;
drop function if exists public.admin_update_listing_limits();

-- ===== Existing transaction issue history/context and required decisions =====
alter table public.request_issues add column if not exists issue_type text;
update public.request_issues set issue_type = 'other' where issue_type is null;
alter table public.request_issues alter column issue_type set default 'other';
alter table public.request_issues alter column issue_type set not null;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.request_issues'::regclass
      and conname = 'request_issues_issue_type_check'
  ) then
    alter table public.request_issues add constraint request_issues_issue_type_check
      check (issue_type in ('not_received', 'condition_or_damage', 'return_dispute', 'guarantee', 'communication', 'other'));
  end if;
end;
$$;

create or replace function public.audit_request_issue_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.append_admin_audit(
    new.reporter_id, 'dispute.report', 'dispute', new.id::text,
    left(new.reason || case when new.description is null then '' else ' — ' || new.description end, 2000),
    jsonb_build_object('request_id', new.request_id, 'issue_type', new.issue_type)
  );
  return new;
end;
$$;
revoke all on function public.audit_request_issue_submission()
  from public, anon, authenticated;
create trigger request_issue_submission_audit_log
after insert on public.request_issues
for each row execute function public.audit_request_issue_submission();

create or replace function public.report_request_issue(
  p_request_id uuid,
  p_reason text,
  p_description text,
  p_issue_type text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_issue public.request_issues%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be logged in to report an issue'
      using errcode = '42501';
  end if;
  perform public.require_marketplace_access('report a transaction issue');

  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'Describe the issue in 3 to 1000 characters' using errcode = '22023';
  end if;
  if v_description is not null and char_length(v_description) > 2000 then
    raise exception 'The description must be 2000 characters or fewer' using errcode = '22023';
  end if;
  if p_issue_type is null or p_issue_type not in (
    'not_received', 'condition_or_damage', 'return_dispute',
    'guarantee', 'communication', 'other'
  ) then
    raise exception 'Choose a transaction issue type' using errcode = '22023';
  end if;

  select * into v_request from public.requests where id = p_request_id;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if v_uid <> v_request.requester_id and v_uid <> v_request.owner_id then
    raise exception 'Only the two participants can report an issue on this request' using errcode = '42501';
  end if;
  if v_request.status not in ('handed_over', 'completed') then
    raise exception 'An issue can only be reported on a request that is handed over or completed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.request_issues i
    where i.request_id = v_request.id and i.reporter_id = v_uid and i.status = 'open'
  ) then
    raise exception 'You already have an open issue on this request' using errcode = '22023';
  end if;

  insert into public.request_issues (request_id, reporter_id, issue_type, reason, description)
  values (v_request.id, v_uid, p_issue_type, v_reason, v_description)
  returning * into v_issue;
  return jsonb_build_object(
    'id', v_issue.id, 'request_id', v_issue.request_id, 'issue_type', v_issue.issue_type,
    'status', v_issue.status, 'reported_at', v_issue.reported_at
  );
exception when unique_violation then
  raise exception 'You already have an open issue on this request' using errcode = '22023';
end;
$$;
revoke all on function public.report_request_issue(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.report_request_issue(uuid, text, text, text)
  to authenticated;

-- The old RPC remains callable for clients that have not refreshed; its
-- reports are classified as "other". New clients submit a typed category.
create or replace function public.report_request_issue(
  p_request_id uuid,
  p_reason text,
  p_description text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.report_request_issue(p_request_id, p_reason, p_description, 'other');
$$;
revoke all on function public.report_request_issue(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.report_request_issue(uuid, text, text)
  to authenticated;


create or replace function public.admin_list_request_issues_dashboard(p_status text default 'open')
returns table (
  id uuid, request_id uuid, listing_title text, request_type text, request_status text,
  start_date date, end_date date, reporter_id uuid, reporter_name text,
  reporter_role text, other_participant_id uuid, other_participant_name text,
  issue_type text, reason text, description text, status text, reported_at timestamptz,
  resolved_at timestamptz, resolved_by uuid, resolution_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see transaction issues' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('open', 'resolved', 'dismissed', 'all') then
    raise exception 'Status must be open, resolved, dismissed or all' using errcode = '22023';
  end if;
  return query
  select i.id, i.request_id, coalesce(l.title, r.listing_snapshot->>'title', 'Listing history'),
         r.request_type, r.status, r.start_date, r.end_date, i.reporter_id,
         coalesce(pr.full_name, ur.raw_user_meta_data->>'full_name', 'Unknown'),
         case when i.reporter_id = r.requester_id then 'requester' else 'owner' end,
         case when i.reporter_id = r.requester_id then r.owner_id else r.requester_id end,
         case when i.reporter_id = r.requester_id
           then coalesce(po.full_name, uo.raw_user_meta_data->>'full_name', 'Unknown')
           else coalesce(pe.full_name, ue.raw_user_meta_data->>'full_name', 'Unknown') end,
         i.issue_type, i.reason, i.description, i.status, i.reported_at,
         i.resolved_at, i.resolved_by, i.resolution_note
  from public.request_issues i
  join public.requests r on r.id = i.request_id
  left join public.listings l on l.id = r.listing_id
  left join public.profiles pr on pr.id = i.reporter_id
  left join auth.users ur on ur.id = i.reporter_id
  left join public.profiles po on po.id = r.owner_id
  left join auth.users uo on uo.id = r.owner_id
  left join public.profiles pe on pe.id = r.requester_id
  left join auth.users ue on ue.id = r.requester_id
  where p_status = 'all' or i.status = p_status
  order by i.reported_at desc;
end;
$$;
revoke all on function public.admin_list_request_issues_dashboard(text)
  from public, anon, authenticated;
grant execute on function public.admin_list_request_issues_dashboard(text)
  to authenticated;

create or replace function public.admin_get_request_issue_context(p_issue_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_issue public.request_issues%rowtype;
  v_request public.requests%rowtype;
  v_listing_title text;
  v_requester_name text;
  v_owner_name text;
  v_statements jsonb;
begin
  if not public.is_admin() then raise exception 'Only admins can review transaction history' using errcode = '42501'; end if;
  select * into v_issue from public.request_issues where id = p_issue_id;
  if not found then raise exception 'Issue not found' using errcode = 'P0002'; end if;
  select * into v_request from public.requests where id = v_issue.request_id;
  if not found then raise exception 'The transaction history is unavailable' using errcode = 'P0002'; end if;
  select l.title into v_listing_title from public.listings l where l.id = v_request.listing_id;
  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), 'Unknown')
    into v_requester_name from public.profiles p left join auth.users u on u.id = p.id where p.id = v_request.requester_id;
  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), 'Unknown')
    into v_owner_name from public.profiles p left join auth.users u on u.id = p.id where p.id = v_request.owner_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'reporter_id', i.reporter_id,
    'reporter_name', coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), 'Unknown'),
    'reporter_role', case when i.reporter_id = v_request.requester_id then 'requester' else 'owner' end,
    'issue_type', i.issue_type,
    'reason', i.reason,
    'description', i.description,
    'status', i.status,
    'reported_at', i.reported_at,
    'resolved_at', i.resolved_at,
    'resolution_note', i.resolution_note
  ) order by i.reported_at), '[]'::jsonb)
    into v_statements
  from public.request_issues i
  left join public.profiles p on p.id = i.reporter_id
  left join auth.users u on u.id = i.reporter_id
  where i.request_id = v_request.id;

  return jsonb_build_object(
    'issue_id', v_issue.id,
    'issue_type', v_issue.issue_type,
    'request', jsonb_build_object(
      'id', v_request.id,
      'listing_id', v_request.listing_id,
      'listing_title', coalesce(v_listing_title, v_request.listing_snapshot->>'title', 'Listing history'),
      'request_type', v_request.request_type,
      'status', v_request.status,
      'start_date', v_request.start_date,
      'end_date', v_request.end_date,
      'created_at', v_request.created_at,
      'updated_at', v_request.updated_at,
      'decided_at', v_request.decided_at,
      'handed_over_at', v_request.handed_over_at,
      'completed_at', v_request.completed_at,
      'cancelled_at', v_request.cancelled_at,
      'cancelled_by', v_request.cancelled_by,
      'cancellation_reason', v_request.cancellation_reason,
      'decision_note', v_request.decision_note,
      'message', v_request.message,
      'selected_guarantee', v_request.selected_guarantee,
      'agreed_price', v_request.agreed_price,
      'rental_days', v_request.rental_days,
      'listing_snapshot', v_request.listing_snapshot,
      'agreed_terms', v_request.agreed_terms,
      'owner_handover_confirmed_at', v_request.owner_handover_confirmed_at,
      'requester_handover_confirmed_at', v_request.requester_handover_confirmed_at,
      'owner_return_confirmed_at', v_request.owner_return_confirmed_at,
      'requester_return_confirmed_at', v_request.requester_return_confirmed_at,
      'requester_name', v_requester_name,
      'owner_name', v_owner_name
    ),
    'statements', v_statements
  );
end;
$$;
revoke all on function public.admin_get_request_issue_context(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_request_issue_context(uuid) to authenticated;

create or replace function public.audit_request_issue_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'open' and new.status in ('resolved', 'dismissed') then
    perform public.append_admin_audit(
      new.resolved_by, 'dispute.' || new.status, 'dispute', new.id::text,
      coalesce(nullif(btrim(new.resolution_note), ''), 'Issue marked ' || new.status),
      jsonb_build_object('request_id', new.request_id, 'reporter_id', new.reporter_id,
                         'issue_type', new.issue_type, 'issue_reason', new.reason)
    );
  end if;
  return new;
end;
$$;
revoke all on function public.audit_request_issue_decision() from public, anon, authenticated;
drop trigger if exists request_issue_audit_log on public.request_issues;
create trigger request_issue_audit_log
after update of status on public.request_issues
for each row execute function public.audit_request_issue_decision();

create or replace function public.admin_resolve_request_issue(
  p_issue_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_issue public.request_issues%rowtype;
begin
  if not public.is_admin() then raise exception 'Only admins can resolve transaction issues' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('resolved', 'dismissed') then
    raise exception 'Decision must be resolved or dismissed' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 2000 then
    raise exception 'The resolution reason must be 2000 characters or fewer' using errcode = '22023';
  end if;
  select * into v_issue from public.request_issues where id = p_issue_id for update;
  if not found then raise exception 'Issue not found' using errcode = 'P0002'; end if;
  if v_issue.status <> 'open' then
    return jsonb_build_object('id', v_issue.id, 'status', v_issue.status,
                              'resolved_at', v_issue.resolved_at, 'resolution_note', v_issue.resolution_note);
  end if;
  if v_note is null or char_length(v_note) < 3 then
    raise exception 'A resolution reason of 3 to 2000 characters is required' using errcode = '22023';
  end if;
  update public.request_issues
  set status = p_decision, resolved_at = now(), resolved_by = v_uid, resolution_note = v_note
  where id = p_issue_id returning * into v_issue;
  return jsonb_build_object('id', v_issue.id, 'status', v_issue.status,
                            'resolved_at', v_issue.resolved_at, 'resolution_note', v_issue.resolution_note);
end;
$$;
revoke all on function public.admin_resolve_request_issue(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_resolve_request_issue(uuid, text, text)
  to authenticated;

-- ===== Dashboard totals, categories/user reports/audit indexes =====
create or replace function public.admin_dashboard_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Colombo')::date;
begin
  if not public.is_admin() then raise exception 'Only admins can view the operations dashboard' using errcode = '42501'; end if;
  return jsonb_build_object(
    'pending_listings', (select count(*) from public.listings l where l.status = 'pending'),
    'open_reports', (select count(*) from public.listing_reports r where r.status = 'open')
                 + (select count(*) from public.account_reports r where r.status = 'open'),
    'open_disputes', (select count(*) from public.request_issues i where i.status = 'open'),
    'overdue_rentals', (select count(*) from public.requests r where r.request_type = 'rent'
                         and r.status = 'handed_over' and r.end_date < v_today)
  );
end;
$$;
revoke all on function public.admin_dashboard_counts() from public, anon, authenticated;
grant execute on function public.admin_dashboard_counts() to authenticated;

create or replace function public.admin_search_audit_log(
  p_query text default null,
  p_entity_type text default null,
  p_limit integer default 100
)
returns table (
  id uuid, actor_id uuid, actor_name text, action text, entity_type text,
  entity_id text, reason text, metadata jsonb, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_entity text := nullif(btrim(coalesce(p_entity_type, '')), '');
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 200));
begin
  if not public.is_admin() then raise exception 'Only admins can search the audit log' using errcode = '42501'; end if;
  return query
  select a.id, a.actor_id,
         coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
                  nullif(btrim(u.email), ''), 'Unknown'),
         a.action, a.entity_type, a.entity_id, a.reason, a.metadata, a.created_at
  from public.admin_audit_log a
  left join public.profiles p on p.id = a.actor_id
  left join auth.users u on u.id = a.actor_id
  where (v_entity is null or a.entity_type = v_entity)
    and (v_query is null or a.action ilike '%' || v_query || '%'
         or a.entity_type ilike '%' || v_query || '%'
         or a.entity_id ilike '%' || v_query || '%'
         or a.reason ilike '%' || v_query || '%'
         or a.metadata::text ilike '%' || v_query || '%'
         or p.full_name ilike '%' || v_query || '%'
         or u.email ilike '%' || v_query || '%')
  order by a.created_at desc, a.id desc
  limit v_limit;
end;
$$;
revoke all on function public.admin_search_audit_log(text, text, integer)
  from public, anon, authenticated;
grant execute on function public.admin_search_audit_log(text, text, integer)
  to authenticated;

-- Make the database browse RPC omit moderation-hidden rows even if status is
-- changed outside the normal hide/restore functions. The existing argument
-- contract and pagination/sorting behavior are otherwise preserved.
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
  id uuid, seller_id uuid, title text, description text, category_id bigint,
  listing_type text, price numeric, price_period text, location text,
  condition text, status text, guarantee_options text[], created_at timestamptz,
  updated_at timestamptz, total_count bigint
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
  if p_min_price is not null and p_min_price < 0 then raise exception 'The minimum price cannot be negative' using errcode = '22023'; end if;
  if p_max_price is not null and p_min_price is not null and p_max_price < p_min_price then raise exception 'The maximum price cannot be below the minimum price' using errcode = '22023'; end if;
  if p_conditions is not null then
    select array_agg(value) into v_conditions from unnest(p_conditions) as value where value is not null and btrim(value) <> '';
    if v_conditions is null then v_conditions := array[]::text[]; end if;
  end if;
  return query
  select l.id, l.seller_id, l.title, l.description, l.category_id, l.listing_type,
         l.price, l.price_period, l.location, l.condition, l.status,
         case
           when l.listing_type = 'rent' and not l.guarantee_options_explicit then
             array['Temporary custody of CINEC Student ID until item return (where permitted)', 'Temporary custody of NIC until item return (where permitted)']::text[] || coalesce(l.guarantee_options, array[]::text[])
           else l.guarantee_options
         end,
         l.created_at, l.updated_at, count(*) over() as total_count
  from public.listings l
  left join public.categories c on c.id = l.category_id
  where l.status = 'approved'
    and not public.is_listing_hidden_for_moderation(l.id)
    and (p_type is null or p_type = 'all' or l.listing_type = p_type)
    and (p_category_id is null or l.category_id = p_category_id)
    and (p_min_price is null or (l.price is not null and l.price >= p_min_price))
    and (p_max_price is null or (l.price is not null and l.price <= p_max_price))
    and (v_conditions is null or cardinality(v_conditions) = 0 or l.condition = any(v_conditions))
    and (v_search is null or not exists (
      select 1 from unnest(regexp_split_to_array(lower(v_search), '\s+')) as word
      where word <> '' and position(word in lower(l.title || ' ' || coalesce(l.description, '') || ' ' || l.location || ' ' || coalesce(c.name, ''))) = 0
    ))
  order by case when v_sort = 'oldest' then l.created_at end asc,
           case when v_sort = 'price_asc' then l.price end asc nulls last,
           case when v_sort = 'price_desc' then l.price end desc nulls last,
           case when v_sort = 'title' then l.title end asc,
           case when v_sort in ('newest', 'price_asc', 'price_desc') then l.created_at end desc,
           case when v_sort in ('oldest', 'title') then l.created_at end asc,
           l.id
  limit v_limit offset v_offset;
end;
$$;

-- Public listing-report RLS and browse/detail paths remain scoped to approved
-- listings. Hidden state is also checked explicitly by browse_listings above.

commit;
