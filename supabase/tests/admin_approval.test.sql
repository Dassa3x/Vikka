begin;

select plan(6);

select ok(
  to_regprocedure('public.admin_approve_listing(uuid)') is not null,
  'Admin approval function exists'
);

select ok(
  has_function_privilege(
    'anon',
    'public.admin_approve_listing(uuid)',
    'EXECUTE'
  ) = false,
  'Anonymous users cannot execute approval function'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.admin_approve_listing(uuid)',
    'EXECUTE'
  ),
  'Authenticated users can call the function for internal role checks'
);

select ok(
  pg_get_functiondef(
    'public.admin_approve_listing(uuid)'::regprocedure
  ) like '%user_roles%',
  'Function checks user roles'
);

select ok(
  pg_get_functiondef(
    'public.admin_approve_listing(uuid)'::regprocedure
  ) like '%pending%',
  'Function checks pending listing status'
);

-- public.is_admin() exists for read policies. The decision functions keep
-- their own user_roles check, so a listing can never be approved through a
-- helper that was meant for reading.
select ok(
  pg_get_functiondef('public.admin_approve_listing(uuid)'::regprocedure) not like '%is_admin%'
  and pg_get_functiondef('public.admin_reject_listing(uuid,text)'::regprocedure) not like '%is_admin%',
  'Approval and rejection do not call the read-policy helper is_admin()'
);

select * from finish();

rollback;