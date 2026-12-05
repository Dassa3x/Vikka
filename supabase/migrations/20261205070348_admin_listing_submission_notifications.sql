begin;

alter table public.notifications
  drop constraint if exists notifications_kind_check;

alter table public.notifications
  add constraint notifications_kind_check
  check (kind in (
    'request_received',
    'request_accepted',
    'request_declined',
    'request_cancelled',
    'handover_confirmed',
    'exchange_completed',
    'return_reported',
    'listing_approved',
    'listing_rejected',
    'listing_submitted'
  ));

comment on constraint notifications_kind_check on public.notifications is
  'Supported in-app notifications for request changes and listing submission/review.';

create or replace function public.notify_admins_listing_submitted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid;
begin
  -- Draft saves are private and do not enter the moderation queue. Notify only
  -- when a listing first enters pending review, including owner resubmissions.
  if new.status is distinct from 'pending'
     or (tg_op = 'UPDATE' and old.status = 'pending') then
    return new;
  end if;

  for v_admin_id in
    select ur.user_id
    from public.user_roles ur
    where ur.role = 'admin'
  loop
    perform public.add_notification(
      v_admin_id,
      'listing_submitted',
      'New listing awaiting review',
      new.title || ' is waiting for admin review.',
      null,
      new.id
    );
  end loop;

  return new;
end;
$$;

revoke all on function public.notify_admins_listing_submitted()
  from public, anon, authenticated;

drop trigger if exists listings_notify_admin_submission on public.listings;

create trigger listings_notify_admin_submission
after insert or update on public.listings
for each row
execute function public.notify_admins_listing_submitted();

commit;
