-- Align the contact RPC with the app's acceptance-only privacy promise.
-- Does not modify any account, listing, request or contact record.
create or replace function public.request_contact_details(p_request_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request public.requests%rowtype;
  v_other uuid;
  v_name text;
  v_email text;
  v_phone text;
  v_pickup text;
begin
  if v_uid is null then
    raise exception 'You must be logged in to see contact details' using errcode = '42501';
  end if;
  select * into v_request from public.requests where id = p_request_id;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_uid <> v_request.requester_id and v_uid <> v_request.owner_id then
    raise exception 'Only the two participants can see the contact details of a request' using errcode = '42501';
  end if;
  if v_request.status not in ('accepted', 'handed_over', 'completed') then
    raise exception 'Contact details are shared only after acceptance and are unavailable for cancelled or declined requests' using errcode = '22023';
  end if;
  v_other := case when v_uid = v_request.requester_id then v_request.owner_id else v_request.requester_id end;
  select p.full_name, u.email, p.contact_phone into v_name, v_email, v_phone
    from public.profiles p join auth.users u on u.id = p.id where p.id = v_other;
  select l.pickup_location into v_pickup from public.listings l where l.id = v_request.listing_id;
  return jsonb_build_object('available', true,
    'participant', case when v_uid = v_request.requester_id then 'owner' else 'requester' end,
    'full_name', coalesce(v_name, ''), 'email', coalesce(v_email, ''),
    'phone_number', v_phone, 'phone_verified', false, 'pickup_location', v_pickup);
end;
$$;
revoke all on function public.request_contact_details(uuid) from public, anon;
grant execute on function public.request_contact_details(uuid) to authenticated;
