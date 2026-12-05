-- Existing records remain unchanged; selection is required only for NEW
-- rental requests whose listing offers options. Legacy empty-option listings
-- remain requestable without a guarantee. The snapshot is returned by the
-- existing participant-only list_my_requests RPC.
alter table public.requests add column selected_guarantee text;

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
-- Alphabetically after requests_apply_listing_rules_trigger, which builds
-- the terms snapshot and derives the trusted owner/type.
create trigger requests_zz_guarantee_guard before insert or update on public.requests
for each row execute function public.guard_request_guarantee();
revoke all on function public.guard_request_guarantee() from public, anon, authenticated;

create function public.submit_request(p_listing_id uuid, p_start_date date, p_end_date date, p_message text, p_selected_guarantee text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_request public.requests%rowtype;
begin
  if v_uid is null then raise exception 'You must be logged in to send a request' using errcode = '42501'; end if;
  perform public.require_marketplace_access('send requests');
  insert into public.requests(listing_id, requester_id, start_date, end_date, message, selected_guarantee)
    values(p_listing_id, v_uid, p_start_date, p_end_date, nullif(btrim(coalesce(p_message, '')), ''), p_selected_guarantee)
    returning * into v_request;
  return public.request_action_json(v_request);
end; $$;
revoke all on function public.submit_request(uuid,date,date,text,text) from public, anon;
grant execute on function public.submit_request(uuid,date,date,text,text) to authenticated;
-- The old four-argument RPC remains backward compatible, but its INSERT is
-- also subject to the trigger: it cannot bypass required guarantee selection.

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('request_received','request_accepted','request_declined','request_cancelled','handover_confirmed','exchange_completed','return_reported','listing_approved','listing_rejected'));

create function public.notify_listing_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'pending' and new.status in ('approved','rejected') and new.status is distinct from old.status then
    perform public.add_notification(new.seller_id, 'listing_' || new.status,
      case when new.status = 'approved' then 'Listing approved' else 'Listing changes requested' end,
      case when new.status = 'approved' then new.title || ' is now published.' else new.title || ': ' || coalesce(new.rejection_reason, 'Check My Listings for feedback.') end,
      null, new.id);
  end if;
  return new;
end; $$;
revoke all on function public.notify_listing_decision() from public, anon, authenticated;
create trigger listings_notify_decision after update of status on public.listings
for each row execute function public.notify_listing_decision();
