-- Keep text return contracts stable against Supabase Auth's varchar email column.
-- This correction follows the already-applied dashboard migration; do not rerun it.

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
