begin;

-- The admin Users page needs a default, paginated directory and a site-wide
-- registered-account total. Return only the same minimal account fields used
-- by search; private profile and marketplace activity remain opt-in details.
create or replace function public.admin_list_users(
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_total_users bigint;
  v_users jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only admins can list accounts'
      using errcode = '42501';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 50
     or p_offset is null or p_offset < 0 then
    raise exception 'Choose a page size from 1 to 50 and a non-negative offset'
      using errcode = '22023';
  end if;

  select count(*)
    into v_total_users
  from auth.users;

  select coalesce(
    jsonb_agg(
      to_jsonb(listed)
      order by listed.account_created_at desc, listed.user_id desc
    ),
    '[]'::jsonb
  )
    into v_users
  from (
    select
      u.id as user_id,
      coalesce(
        nullif(btrim(p.full_name), ''),
        nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
        nullif(btrim(u.raw_user_meta_data->>'name'), ''),
        'Unknown'
      ) as full_name,
      coalesce(u.email::text, '') as email,
      coalesce(ur.role, 'buyer') as role,
      u.email_confirmed_at is not null as email_confirmed,
      u.created_at as account_created_at,
      u.last_sign_in_at,
      public.is_account_suspended(u.id) as suspended,
      case when public.is_account_suspended(u.id) then (
        select a.reason
        from public.user_moderation_actions a
        where a.user_id = u.id and a.action = 'suspended'
        order by a.created_at desc, a.id desc
        limit 1
      ) end as suspension_reason,
      (
        select count(*)
        from public.user_moderation_actions a
        where a.user_id = u.id and a.action = 'warning'
      ) as warning_count
    from auth.users u
    left join public.profiles p on p.id = u.id
    left join public.user_roles ur on ur.user_id = u.id
    order by u.created_at desc, u.id desc
    limit p_limit offset p_offset
  ) listed;

  return jsonb_build_object(
    'total_users', v_total_users,
    'users', v_users
  );
end;
$$;

revoke all on function public.admin_list_users(integer, integer)
  from public, anon, authenticated;
grant execute on function public.admin_list_users(integer, integer)
  to authenticated;

comment on function public.admin_list_users(integer, integer) is
  'Admin-only paginated account directory. Counts all registered auth accounts, including unconfirmed email addresses; exposes no private profile or marketplace activity fields.';

commit;
