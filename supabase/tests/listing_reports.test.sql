begin;

-- Day 3 (03 Dec 2026) - listing reports (migration 20261203103000_listing_reports.sql).

select plan(34);

-- ===== Fixture (as superuser) =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('ae000000-0000-4000-8000-00000000000a', 'report.seller@student.cinec.edu', now(), '{"full_name":"Report Seller"}'::jsonb),
  ('ae000000-0000-4000-8000-00000000000b', 'report.one@student.cinec.edu', now(), '{"full_name":"Reporter One"}'::jsonb),
  ('ae000000-0000-4000-8000-00000000000c', 'report.two@student.cinec.edu', now(), '{"full_name":"Reporter Two"}'::jsonb),
  ('ae000000-0000-4000-8000-00000000000d', 'report.admin@local.test', now(), '{"full_name":"Report Admin"}'::jsonb);

update public.profiles set registration_no = 'TEST/REPORT/A'
where id = 'ae000000-0000-4000-8000-00000000000a';

update public.profiles set registration_no = 'TEST/REPORT/B'
where id = 'ae000000-0000-4000-8000-00000000000b';

update public.profiles set registration_no = 'TEST/REPORT/C'
where id = 'ae000000-0000-4000-8000-00000000000c';

update public.user_roles set role = 'admin'
where user_id = 'ae000000-0000-4000-8000-00000000000d';

-- Simulate an older account whose signup/profile backfill left a blank name.
-- The admin report RPC must still recover the identity from Auth metadata.
update public.profiles set full_name = null
where id = 'ae000000-0000-4000-8000-00000000000c';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, price_period, location, condition, status)
values
  ('be000000-0000-4000-8000-000000000001', 'ae000000-0000-4000-8000-00000000000a', 'Reported lamp', 'A lamp.', (select id from public.categories where slug = 'electronics'), 'sell', 1200, null, 'Malabe', 'Good', 'approved'),
  ('be000000-0000-4000-8000-000000000002', 'ae000000-0000-4000-8000-00000000000a', 'Pending lamp', 'Another lamp.', (select id from public.categories where slug = 'electronics'), 'sell', 900, null, 'Malabe', 'Good', 'pending'),
  ('be000000-0000-4000-8000-000000000003', 'ae000000-0000-4000-8000-00000000000b', 'Reporter own lamp', 'My own lamp.', (select id from public.categories where slug = 'electronics'), 'sell', 800, null, 'Malabe', 'Good', 'approved'),
  ('be000000-0000-4000-8000-000000000004', 'ae000000-0000-4000-8000-00000000000b', 'Unreported draft', 'A draft.', (select id from public.categories where slug = 'electronics'), 'sell', 700, null, 'Malabe', 'Good', 'draft');

-- ===== Grants =====
select ok(
  has_function_privilege('anon', 'public.submit_listing_report(uuid,text,text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.admin_list_listing_reports(text)', 'EXECUTE') = false
  and has_function_privilege('anon', 'public.admin_resolve_listing_report(uuid,text,text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.submit_listing_report(uuid,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_list_listing_reports(text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_resolve_listing_report(uuid,text,text)', 'EXECUTE'),
  'A guest cannot report or read reports; a signed-in user can call the functions'
);

select is(
  (select has_table_privilege('authenticated', 'public.listing_reports', 'INSERT')
     or has_table_privilege('authenticated', 'public.listing_reports', 'UPDATE')
     or has_table_privilege('authenticated', 'public.listing_reports', 'DELETE')),
  false,
  'No signed-in user can write to listing_reports directly'
);

-- ===== A guest =====
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'misleading', 'Not as described')$sql$,
  '42501',
  'A guest cannot report a listing'
);

-- ===== Reporter One =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'misleading', '  The photo is not the item  ')$sql$,
  'A student reports a published listing'
);

select is(
  (select reason || '|' || details || '|' || status
     from public.listing_reports
     where listing_id = 'be000000-0000-4000-8000-000000000001'
       and reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
  'misleading|The photo is not the item|open',
  'The report keeps the reason, the trimmed description and starts open'
);

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'other', 'Again')$sql$,
  '23505',
  'A second open report by the same student for the same listing is refused'
);

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000003', 'misleading', 'Mine')$sql$,
  '42501',
  'A student cannot report their own listing'
);

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000002', 'misleading', 'Not public')$sql$,
  '22023',
  'A listing that is not published cannot be reported'
);

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'because', 'Unknown reason')$sql$,
  '22023',
  'An unknown reason is refused'
);

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'other', repeat('x', 1001))$sql$,
  '22023',
  'A description longer than 1000 characters is refused'
);

select throws_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-0000000000ff', 'other', 'Missing')$sql$,
  'P0002',
  'A report for a listing that does not exist is refused'
);

select throws_ok(
  $sql$select public.admin_list_listing_reports('open')$sql$,
  '42501',
  'A student cannot open the report queue'
);

select throws_ok(
  $sql$select public.admin_resolve_listing_report(
         (select id from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
         'dismissed', 'Nothing'
       )$sql$,
  '42501',
  'A student cannot close a report'
);

select is(
  (select count(*)::int from public.listing_reports),
  1,
  'A student sees only their own report'
);

-- A direct write is refused or changes nothing.
do $$
begin
  begin
    update public.listing_reports set status = 'dismissed';
  exception when others then
    null;
  end;
end;
$$;

select is(
  (select status from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
  'open',
  'A report cannot be closed by a direct table update'
);

-- ===== Reporter Two =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'prohibited', 'Not allowed on campus')$sql$,
  'Another student reports the same listing'
);

select lives_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000003', 'duplicate', 'Already listed')$sql$,
  'A student reports the listing of another student'
);

select is(
  (select count(*)::int from public.listing_reports),
  2,
  'A student sees their own two reports and none of the other student'
);

-- ===== The seller of the reported listing =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int from public.listing_reports),
  0,
  'The seller never sees the reports on their listing'
);

-- ===== The admin =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select count(*)::int || '|' || count(distinct listing_title)::text || '|' || string_agg(reporter_name, ',' order by reporter_name)
     from public.admin_list_listing_reports('open')),
  '3|2|Reporter One,Reporter Two,Reporter Two',
  'The admin sees every open report and recovers reporter names when profiles.full_name is blank'
);

select throws_ok(
  $sql$select * from public.admin_list_listing_reports('everything')$sql$,
  '22023',
  'An unknown status filter is refused'
);

select lives_ok(
  $sql$select public.admin_resolve_listing_report(
         (select id from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
         'resolved', '  Listing corrected by the seller  '
       )$sql$,
  'The admin resolves a report with a note'
);

select is(
  (select status || '|' || (resolved_by = 'ae000000-0000-4000-8000-00000000000d')::text || '|' || resolution_note
     from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
  'resolved|true|Listing corrected by the seller',
  'The decision, the admin and the note are stored'
);

select lives_ok(
  $sql$select public.admin_resolve_listing_report(
         (select id from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
         'resolved', 'Listing corrected by the seller'
       )$sql$,
  'A repeated click on the same decision is not an error'
);

select throws_ok(
  $sql$select public.admin_resolve_listing_report(
         (select id from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
         'dismissed', 'Changed my mind'
       )$sql$,
  '22023',
  'A closed report cannot be decided again'
);

select throws_ok(
  $sql$select public.admin_resolve_listing_report(
         (select id from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000c'
            and listing_id = 'be000000-0000-4000-8000-000000000001'),
         'closed', null
       )$sql$,
  '22023',
  'An unknown decision is refused'
);

select throws_ok(
  $sql$select public.admin_resolve_listing_report('be000000-0000-4000-8000-0000000000ff', 'resolved', null)$sql$,
  'P0002',
  'A decision on a report that does not exist is refused'
);

select is(
  (select count(*)::int from public.admin_list_listing_reports('resolved')),
  1,
  'The resolved report leaves the open queue'
);

-- ===== Reporter One reads the decision and may report again =====
reset role;
select set_config('request.jwt.claims', '{"sub":"ae000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select status || '|' || coalesce(resolution_note, '')
     from public.listing_reports where reporter_id = 'ae000000-0000-4000-8000-00000000000b'),
  'resolved|Listing corrected by the seller',
  'The reporter sees the decision and the note'
);

select lives_ok(
  $sql$select public.submit_listing_report('be000000-0000-4000-8000-000000000001', 'misleading', 'Still wrong')$sql$,
  'After the decision the student may report the listing again'
);

-- ===== Deleting listings =====
select lives_ok(
  $sql$update public.listings set status = 'deactivated' where id = 'be000000-0000-4000-8000-000000000003'$sql$,
  'The owner deactivates their reported listing'
);

select throws_ok(
  $sql$delete from public.listings where id = 'be000000-0000-4000-8000-000000000003'$sql$,
  '23503',
  'A listing with report or moderation history can only be permanently deleted through the audited admin action.',
  'A direct DELETE cannot bypass the audited permanent-delete action'
);

reset role;
select is(
  (select count(*)::int from public.listings where id = 'be000000-0000-4000-8000-000000000003'),
  1,
  'A listing with a report remains present after a direct DELETE attempt'
);

select lives_ok(
  $sql$delete from public.listings where id = 'be000000-0000-4000-8000-000000000004'$sql$,
  'A draft without requests, moderation history or reports can still be deleted'
);

reset role;

select * from finish();

rollback;
