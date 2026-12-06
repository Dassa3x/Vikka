-- Store a private idempotency/lease record for request and cancellation emails.
-- The Edge Function claims and finalizes events through narrow service-role-only
-- RPCs; browser roles cannot read the delivery table or the private email data.

begin;

create table public.marketplace_request_email_deliveries (
  request_id uuid not null
    references public.requests(id) on delete cascade,
  event_type text not null
    check (event_type in ('request_submitted', 'request_cancelled')),
  status text not null default 'sending'
    check (status in ('sending', 'sent', 'failed')),
  attempt_count smallint not null default 1
    check (attempt_count between 1 and 5),
  claim_token uuid,
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (request_id, event_type),
  constraint marketplace_request_email_delivery_state check (
    (status = 'sending' and claim_token is not null and claimed_at is not null and sent_at is null)
    or (status = 'sent' and claim_token is null and claimed_at is null and sent_at is not null)
    or (status = 'failed' and claim_token is null and claimed_at is null and sent_at is null)
  )
);

comment on table public.marketplace_request_email_deliveries is
  'Private, idempotent delivery leases for customer request/cancellation emails. Payload and recipient addresses are never stored in this table.';

alter table public.marketplace_request_email_deliveries enable row level security;
revoke all on public.marketplace_request_email_deliveries
  from public, anon, authenticated, service_role;

-- A server-side Edge Function validates the caller's access token before it
-- supplies p_actor_id. These RPCs are not executable by browser roles.
create function public.claim_marketplace_request_email(
  p_request_id uuid,
  p_event_type text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.requests%rowtype;
  v_delivery public.marketplace_request_email_deliveries%rowtype;
  v_terms jsonb;
  v_requester_email text;
  v_listing_price numeric;
  v_claim_token uuid;
  v_inserted boolean;
  v_total numeric;
begin
  if p_event_type is null
     or p_event_type not in ('request_submitted', 'request_cancelled') then
    raise exception 'Unsupported marketplace email event'
      using errcode = '22023';
  end if;

  if p_actor_id is null then
    raise exception 'An authenticated actor is required'
      using errcode = '42501';
  end if;

  select r.* into v_request
  from public.requests r
  where r.id = p_request_id
  for share;

  if not found then
    raise exception 'Request not found'
      using errcode = 'P0002';
  end if;

  if p_event_type = 'request_submitted'
     and p_actor_id is distinct from v_request.requester_id then
    raise exception 'Only the requester can send a request confirmation email'
      using errcode = '42501';
  end if;

  if p_event_type = 'request_cancelled'
     and (v_request.status <> 'cancelled' or p_actor_id is distinct from v_request.cancelled_by) then
    raise exception 'Only the participant who cancelled this request can send its cancellation email'
      using errcode = '42501';
  end if;

  select u.email into v_requester_email
  from auth.users u
  where u.id = v_request.requester_id;

  if nullif(pg_catalog.btrim(coalesce(v_requester_email, '')), '') is null then
    raise exception 'The requester has no account email address'
      using errcode = '22023';
  end if;

  v_claim_token := pg_catalog.gen_random_uuid();
  insert into public.marketplace_request_email_deliveries (
    request_id, event_type, status, attempt_count, claim_token, claimed_at
  )
  values (
    p_request_id, p_event_type, 'sending', 1, v_claim_token, pg_catalog.now()
  )
  on conflict (request_id, event_type) do nothing
  returning true into v_inserted;

  if coalesce(v_inserted, false) then
    select d.* into v_delivery
    from public.marketplace_request_email_deliveries d
    where d.request_id = p_request_id and d.event_type = p_event_type;
  else
    select d.* into v_delivery
    from public.marketplace_request_email_deliveries d
    where d.request_id = p_request_id and d.event_type = p_event_type
    for update;

    if v_delivery.status = 'sent' then
      return jsonb_build_object('claimed', false, 'reason', 'already_sent');
    end if;

    if v_delivery.status = 'sending'
       and v_delivery.claimed_at > pg_catalog.now() - interval '10 minutes' then
      return jsonb_build_object('claimed', false, 'reason', 'in_progress');
    end if;

    if v_delivery.attempt_count >= 5 then
      return jsonb_build_object('claimed', false, 'reason', 'attempt_limit');
    end if;

    v_claim_token := pg_catalog.gen_random_uuid();
    update public.marketplace_request_email_deliveries d
    set status = 'sending',
        attempt_count = d.attempt_count + 1,
        claim_token = v_claim_token,
        claimed_at = pg_catalog.now(),
        sent_at = null,
        updated_at = pg_catalog.now()
    where d.request_id = p_request_id and d.event_type = p_event_type
    returning d.* into v_delivery;
  end if;

  v_terms := coalesce(v_request.listing_snapshot -> 'terms', '{}'::jsonb);
  v_listing_price := nullif(v_terms ->> 'price', '')::numeric;
  if v_request.request_type = 'rent'
     and v_request.start_date is not null
     and v_request.end_date is not null then
    v_total := coalesce(
      v_request.agreed_price,
      v_listing_price * (v_request.end_date - v_request.start_date)
    );
  else
    v_total := null;
  end if;

  return jsonb_build_object(
    'claimed', true,
    'claim_token', v_delivery.claim_token,
    'payload', jsonb_build_object(
      'recipient_email', v_requester_email,
      'listing_title', coalesce(nullif(v_terms ->> 'title', ''), 'Listing'),
      'listing_type', v_request.request_type,
      'listing_location', nullif(v_terms ->> 'location', ''),
      'listing_price', v_listing_price,
      'listing_price_period', nullif(v_terms ->> 'price_period', ''),
      'request_message', v_request.message,
      'start_date', v_request.start_date,
      'end_date', v_request.end_date,
      'selected_guarantee', nullif(v_request.listing_snapshot ->> 'selected_guarantee', ''),
      'submitted_at', v_request.created_at,
      'cancelled_at', v_request.cancelled_at,
      'cancelled_by_requester', case
        when p_event_type = 'request_cancelled' then v_request.cancelled_by = v_request.requester_id
        else null
      end,
      'cancellation_reason', v_request.cancellation_reason,
      'rental_total', v_total
    )
  );
end;
$$;

revoke all on function public.claim_marketplace_request_email(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_marketplace_request_email(uuid, text, uuid)
  to service_role;

create function public.finish_marketplace_request_email(
  p_request_id uuid,
  p_event_type text,
  p_claim_token uuid,
  p_sent boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.marketplace_request_email_deliveries d
  set status = case when p_sent then 'sent' else 'failed' end,
      claim_token = null,
      claimed_at = null,
      sent_at = case when p_sent then pg_catalog.now() else null end,
      updated_at = pg_catalog.now()
  where d.request_id = p_request_id
    and d.event_type = p_event_type
    and d.status = 'sending'
    and d.claim_token = p_claim_token;

  return found;
end;
$$;

revoke all on function public.finish_marketplace_request_email(uuid, text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.finish_marketplace_request_email(uuid, text, uuid, boolean)
  to service_role;

comment on function public.claim_marketplace_request_email(uuid, text, uuid) is
  'Service-role-only claim for a request_submitted or request_cancelled email. The Edge Function must authenticate the actor first; only the requester receives mail. Claims are deduplicated per request/event and may be retried after failures.';
comment on function public.finish_marketplace_request_email(uuid, text, uuid, boolean) is
  'Completes a marketplace request email delivery claim. A claim token prevents stale workers from finalizing a newer attempt.';

commit;
