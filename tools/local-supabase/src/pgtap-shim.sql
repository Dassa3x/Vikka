-- Minimal pgTAP stand-in so supabase/tests/*.test.sql can run on the local
-- PGlite database as well as on a Supabase project that has pgTAP installed.
-- Only the functions used by the Vikka tests are provided.

create schema if not exists pgtap_local;

create sequence if not exists pgtap_local.test_seq;

create or replace function pgtap_local.plan(n integer)
returns setof text
language sql
as $$
  select '1..' || n::text;
$$;

create or replace function pgtap_local.no_plan()
returns setof text
language sql
as $$
  select '1..0';
$$;

create or replace function pgtap_local._next()
returns integer
language sql
security definer
set search_path = ''
as $$
  select nextval('pgtap_local.test_seq')::integer;
$$;

create or replace function pgtap_local.ok(condition boolean, description text default '')
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
begin
  if condition is true then
    return next 'ok ' || n || ' - ' || description;
  else
    return next 'not ok ' || n || ' - ' || description;
  end if;
end;
$$;

create or replace function pgtap_local.is(got anyelement, expected anyelement, description text default '')
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
begin
  if got is not distinct from expected then
    return next 'ok ' || n || ' - ' || description;
  else
    return next 'not ok ' || n || ' - ' || description
      || E'\n#         got: ' || coalesce(got::text, 'NULL')
      || E'\n#    expected: ' || coalesce(expected::text, 'NULL');
  end if;
end;
$$;

create or replace function pgtap_local.isnt(got anyelement, expected anyelement, description text default '')
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
begin
  if got is distinct from expected then
    return next 'ok ' || n || ' - ' || description;
  else
    return next 'not ok ' || n || ' - ' || description
      || E'\n#         got: ' || coalesce(got::text, 'NULL');
  end if;
end;
$$;

create or replace function pgtap_local.lives_ok(sql text, description text default '')
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
  err text;
begin
  begin
    execute sql;
  exception when others then
    err := sqlerrm;
  end;

  if err is null then
    return next 'ok ' || n || ' - ' || description;
  else
    return next 'not ok ' || n || ' - ' || description || E'\n#        died: ' || err;
  end if;
end;
$$;

-- Two forms:
--   throws_ok(sql, errcode, description)             - code only (older Vikka tests)
--   throws_ok(sql, errcode, message, description)    - code and message pattern
-- The four-argument form is the one real pgTAP tests should use: there the
-- third argument of the three-argument form is the expected message, not a
-- description.
create or replace function pgtap_local.throws_ok(
  sql text,
  errcode text,
  message_or_description text default null,
  description text default null
)
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
  got_code text;
  got_message text;
  wanted_message text;
  wanted_description text;
begin
  if description is null then
    wanted_message := null;
    wanted_description := coalesce(message_or_description, '');
  else
    wanted_message := message_or_description;
    wanted_description := description;
  end if;

  begin
    execute sql;
  exception when others then
    got_code := sqlstate;
    got_message := sqlerrm;
  end;

  if got_code is null then
    return next 'not ok ' || n || ' - ' || wanted_description || E'\n# no exception thrown';
  elsif got_code <> errcode then
    return next 'not ok ' || n || ' - ' || wanted_description
      || E'\n#   got errcode: ' || got_code
      || E'\n#      message: ' || got_message
      || E'\n# wanted errcode: ' || errcode;
  elsif wanted_message is not null
        and (
          (position('.*' in wanted_message) > 0 and got_message !~ wanted_message)
          or (position('.*' in wanted_message) = 0 and position(wanted_message in got_message) = 0)
        ) then
    return next 'not ok ' || n || ' - ' || wanted_description
      || E'\n#      message: ' || got_message
      || E'\n# wanted message: ' || wanted_message;
  else
    return next 'ok ' || n || ' - ' || wanted_description || E'\n#     message: ' || got_message;
  end if;
end;
$$;

create or replace function pgtap_local.is_empty(sql text, description text default '')
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
  row_count integer;
begin
  execute 'select count(*) from (' || sql || ') as _is_empty' into row_count;

  if row_count = 0 then
    return next 'ok ' || n || ' - ' || description;
  else
    return next 'not ok ' || n || ' - ' || description || E'\n#        rows: ' || row_count;
  end if;
end;
$$;

create or replace function pgtap_local.isnt_empty(sql text, description text default '')
returns setof text
language plpgsql
as $$
declare
  n integer := pgtap_local._next();
  row_count integer;
begin
  execute 'select count(*) from (' || sql || ') as _isnt_empty' into row_count;

  if row_count > 0 then
    return next 'ok ' || n || ' - ' || description;
  else
    return next 'not ok ' || n || ' - ' || description;
  end if;
end;
$$;

create or replace function pgtap_local.finish()
returns setof text
language sql
as $$
  select '# tests run: ' || (select last_value from pgtap_local.test_seq)::text;
$$;

grant usage on schema pgtap_local to postgres, anon, authenticated, service_role;
grant usage, select on sequence pgtap_local.test_seq to postgres, anon, authenticated, service_role;
