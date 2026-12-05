-- P1 fix (03 Dec 2026) - request actions authorise the caller before every
-- return path.
--
-- The bug: cancel_request() checked "is this request already cancelled?"
-- and returned the full private state of the request - the agreed terms,
-- the cancellation reason, who cancelled and when - BEFORE it checked
-- whether the caller is the requester or the owner. Any signed-in student
-- who knew a request id could read those details by "cancelling" a request
-- that was already cancelled.
--
-- The fix: the participant check runs first. Only the requester or the
-- owner of the request gets the idempotent "already cancelled" state back;
-- an unrelated caller is refused with 42501 and receives no request data,
-- whatever the status and whatever the arguments. Retries stay safe for the
-- two authorised participants: a repeated cancellation returns the current
-- state and writes no notification and no other side effect.
--
-- Audit of the other request-action functions for the same mistake
-- (03 Dec 2026, reviewed line by line):
--
--   respond_to_request       owner check runs before the repeated-decision
--                            return; an outsider is refused with 42501. OK.
--   confirm_handover         participant check runs before the repeated-
--                            confirmation return and before any state is
--                            read. OK.
--   confirm_return           participant check first, then the rental-only
--                            check, then the repeated-confirmation return.
--                            The rental-only check reveals that a request is
--                            a rental, which the caller already knows from
--                            the listing they requested. OK.
--   request_contact_details  participant check first; data is returned only
--                            after acceptance. OK.
--   submit_rating            a request the caller is not part of raises the
--                            same error as one that does not exist. OK.
--   list_my_requests         returns only rows where the caller is a
--                            participant. OK.
--   admin_resolve_listing_report / admin_list_listing_reports
--                            is_admin() runs first. OK.
--   mark_notification_read / mark_all_notifications_read
--                            scoped to the caller's own rows. OK.
--   add_to_wishlist / remove_from_wishlist / report_listing
--                            no request data is returned; the listing
--                            status they read is public information. OK.
--
-- cancel_request was the only function that returned private data before
-- authorising. The regression tests are in
-- supabase/tests/cancel_authorization.test.sql; they fail on the previous
-- definition of cancel_request and pass on this one.

begin;

-- The Day 1 function took one argument. The lifecycle migration replaced it
-- with an optional reason; the signature stays (uuid, text).
drop function if exists public.cancel_request(uuid);

create or replace function public.cancel_request(
  p_request_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_uid is null then
    raise exception 'You must be logged in to cancel a request'
      using errcode = '42501';
  end if;

  perform public.require_marketplace_access('cancel requests');

  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'The cancellation reason must be 1000 characters or fewer'
      using errcode = '22023';
  end if;

  select * into v_request
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  -- Authorise before EVERY return path. No caller who is not one of the two
  -- participants receives any state of this request, whatever its status.
  if v_uid <> v_request.requester_id and v_uid <> v_request.owner_id then
    raise exception 'Only the requester or the listing owner can cancel this request'
      using errcode = '42501';
  end if;

  -- A repeated click by an authorised participant returns the current state.
  -- The row is not written again, so no notification is sent twice.
  if v_request.status = 'cancelled' then
    return public.request_action_json(v_request);
  end if;

  if v_uid = v_request.requester_id then
    if v_request.status not in ('pending', 'accepted') then
      raise exception 'A request can only be cancelled before the handover is confirmed'
        using errcode = '22023';
    end if;
  elsif v_uid = v_request.owner_id then
    if v_request.status <> 'accepted' then
      raise exception 'The owner can only cancel an accepted request, before the handover is confirmed. Use reject for a pending request.'
        using errcode = '22023';
    end if;
  end if;

  update public.requests
  set status = 'cancelled',
      decided_at = case when status = 'pending' then now() else decided_at end,
      cancelled_at = now(),
      cancelled_by = v_uid,
      cancellation_reason = v_reason
  where id = p_request_id
  returning * into v_request;

  return public.request_action_json(v_request);
end;
$$;

comment on function public.cancel_request(uuid, text) is
  'Cancels a request. Only the requester or the owner may call it, and the caller is authorised before any state of the request is returned. A repeat call by an authorised participant returns the current state without side effects.';

revoke all on function public.cancel_request(uuid, text)
  from public, anon, authenticated;

grant execute on function public.cancel_request(uuid, text)
  to authenticated;

commit;