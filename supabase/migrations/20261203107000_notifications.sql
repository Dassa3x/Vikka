-- Day 3 (03 Dec 2026) - in-app notifications.
--
-- A notification is written by the database when a request changes, so it can
-- never be forged by a client and never depends on a browser being open.
-- Notifications are private to the student they are for.
--
--   list_my_notifications        newest first, optionally unread only
--   my_unread_notification_count one number for the dashboard
--   mark_notification_read       idempotent
--   mark_all_notifications_read  idempotent
--
-- Overdue rentals do not create notifications: overdue is derived when the
-- request list is read, and no scheduled job exists.

begin;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.profiles(id) on delete cascade,
  kind text not null
    check (kind in (
      'request_received',
      'request_accepted',
      'request_declined',
      'request_cancelled',
      'handover_confirmed',
      'exchange_completed'
    )),
  title text not null,
  body text not null,
  request_id uuid
    references public.requests(id) on delete cascade,
  listing_id uuid
    references public.listings(id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.notifications is
  'In-app notifications written by the request trigger. Readable only by the student they are for.';

create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

create index if not exists notifications_user_unread_idx
  on public.notifications (user_id)
  where read_at is null;

alter table public.notifications enable row level security;

-- No table policy at all: only the functions below read or write.
revoke all on public.notifications from anon, authenticated;

-- ===== Internal writer =====

create or replace function public.add_notification(
  p_user_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_request_id uuid,
  p_listing_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    return;
  end if;

  insert into public.notifications (user_id, kind, title, body, request_id, listing_id)
  values (p_user_id, p_kind, p_title, p_body, p_request_id, p_listing_id);
end;
$$;

revoke all on function public.add_notification(uuid, text, text, text, uuid, uuid)
  from public, anon, authenticated;

-- ===== Trigger on requests =====

create or replace function public.requests_notify_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_label text;
begin
  select l.title into v_title
  from public.listings l
  where l.id = new.listing_id;

  v_label := coalesce(v_title, 'a listing');

  if tg_op = 'INSERT' then
    -- No name: the requester's name is shared only after acceptance.
    perform public.add_notification(
      new.owner_id,
      'request_received',
      'New request',
      'Someone sent a request for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'accepted' then
    perform public.add_notification(
      new.requester_id,
      'request_accepted',
      'Your request was accepted',
      'The owner accepted your request for “' || v_label || '”. Contact details are now available.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'rejected' then
    perform public.add_notification(
      new.requester_id,
      'request_declined',
      'Your request was declined',
      'The owner declined your request for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'cancelled' then
    perform public.add_notification(
      case when new.cancelled_by = new.requester_id then new.owner_id else new.requester_id end,
      'request_cancelled',
      'A request was cancelled',
      'The request for “' || v_label || '” was cancelled by the other participant.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'handed_over' then
    perform public.add_notification(
      new.requester_id,
      'handover_confirmed',
      'Handover confirmed',
      'Both sides confirmed the handover for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
    perform public.add_notification(
      new.owner_id,
      'handover_confirmed',
      'Handover confirmed',
      'Both sides confirmed the handover for “' || v_label || '”.',
      new.id,
      new.listing_id
    );
  elsif new.status = 'completed' then
    perform public.add_notification(
      new.requester_id,
      'exchange_completed',
      'Exchange completed',
      '“' || v_label || '” is completed. You can now rate the other participant.',
      new.id,
      new.listing_id
    );
    perform public.add_notification(
      new.owner_id,
      'exchange_completed',
      'Exchange completed',
      '“' || v_label || '” is completed. You can now rate the other participant.',
      new.id,
      new.listing_id
    );
  end if;

  return new;
end;
$$;

revoke all on function public.requests_notify_participants()
  from public, anon, authenticated;

drop trigger if exists requests_notify_participants on public.requests;

create trigger requests_notify_participants
after insert or update of status
on public.requests
for each row
execute function public.requests_notify_participants();

-- ===== Read =====

create or replace function public.list_my_notifications(p_unread_only boolean default false)
returns table (
  id uuid,
  kind text,
  title text,
  body text,
  request_id uuid,
  listing_id uuid,
  read_at timestamptz,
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
    raise exception 'You must be logged in to see your notifications'
      using errcode = '42501';
  end if;

  return query
  select n.id, n.kind, n.title, n.body, n.request_id, n.listing_id, n.read_at, n.created_at
  from public.notifications n
  where n.user_id = v_uid
    and (not coalesce(p_unread_only, false) or n.read_at is null)
  order by n.created_at desc
  limit 100;
end;
$$;

revoke all on function public.list_my_notifications(boolean)
  from public, anon, authenticated;

grant execute on function public.list_my_notifications(boolean)
  to authenticated;

create or replace function public.my_unread_notification_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.notifications n
  where n.user_id = (select auth.uid())
    and n.read_at is null;
$$;

revoke all on function public.my_unread_notification_count()
  from public, anon, authenticated;

grant execute on function public.my_unread_notification_count()
  to authenticated;

-- ===== Mark as read =====

create or replace function public.mark_notification_read(p_notification_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_read_at timestamptz;
begin
  if v_uid is null then
    raise exception 'You must be logged in to change your notifications'
      using errcode = '42501';
  end if;

  update public.notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and user_id = v_uid
  returning read_at into v_read_at;

  -- A notification of another student looks the same as one that does not exist.
  if v_read_at is null then
    raise exception 'Notification not found'
      using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', p_notification_id, 'read_at', v_read_at);
end;
$$;

revoke all on function public.mark_notification_read(uuid)
  from public, anon, authenticated;

grant execute on function public.mark_notification_read(uuid)
  to authenticated;

create or replace function public.mark_all_notifications_read()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_updated integer;
begin
  if v_uid is null then
    raise exception 'You must be logged in to change your notifications'
      using errcode = '42501';
  end if;

  update public.notifications
  set read_at = now()
  where user_id = v_uid
    and read_at is null;

  get diagnostics v_updated = row_count;

  return jsonb_build_object('updated', v_updated);
end;
$$;

revoke all on function public.mark_all_notifications_read()
  from public, anon, authenticated;

grant execute on function public.mark_all_notifications_read()
  to authenticated;

commit;
