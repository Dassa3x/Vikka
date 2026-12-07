begin;

-- Corrective moderation, evidence review, permanent deletion and history
-- retention (migrations 20261205080000_admin_report_moderation.sql and
-- 20261206110000_close_listing_reports_on_resubmission.sql).
select plan(35);

-- ===== Fixture =====
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('af000000-0000-4000-8000-00000000000a', 'moderation.seller@student.cinec.edu', now(), '{"full_name":"Moderation Seller"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000b', 'moderation.reporter@student.cinec.edu', now(), '{"full_name":"Moderation Reporter"}'::jsonb),
  ('af000000-0000-4000-8000-00000000000c', 'moderation.admin@local.test', now(), '{"full_name":"Moderation Admin"}'::jsonb);

update public.user_roles set role = 'admin'
where user_id = 'af000000-0000-4000-8000-00000000000c';

-- Exercise the Auth-metadata fallback used by admin_list_listing_reports.
update public.profiles set full_name = null
where id = 'af000000-0000-4000-8000-00000000000b';

insert into public.listings (id, seller_id, title, description, category_id, listing_type, price, location, condition, status)
values
  ('bf000000-0000-4000-8000-000000000001', 'af000000-0000-4000-8000-00000000000a', 'Digital Multimeter', 'Digital multimeter in working order.', (select id from public.categories where slug = 'electronics'), 'sell', 2500, 'Malabe', 'Good', 'approved'),
  ('bf000000-0000-4000-8000-000000000002', 'af000000-0000-4000-8000-00000000000a', 'Projector with request history', 'Projector used for presentations.', (select id from public.categories where slug = 'electronics'), 'sell', 8000, 'Malabe', 'Good', 'approved');
update public.listings
set listing_fee_status = 'legacy_exempt', listing_fee_policy_version = 0
where id in ('bf000000-0000-4000-8000-000000000001', 'bf000000-0000-4000-8000-000000000002');

insert into public.listing_reports (id, listing_id, reporter_id, reason, details)
values
  ('cf000000-0000-4000-8000-000000000001', 'bf000000-0000-4000-8000-000000000001', 'af000000-0000-4000-8000-00000000000b', 'misleading', 'No clear photo of the item.'),
  ('cf000000-0000-4000-8000-000000000002', 'bf000000-0000-4000-8000-000000000002', 'af000000-0000-4000-8000-00000000000b', 'other', 'Preserve the request history.');

insert into public.listing_images (id, listing_id, storage_path, sort_order)
values
  ('df000000-0000-4000-8000-000000000001', 'bf000000-0000-4000-8000-000000000001', 'af000000-0000-4000-8000-00000000000a/bf000000-0000-4000-8000-000000000001/multimeter.png', 0);

-- The legacy photo-change trigger returns an approved listing to review; set
-- it public again after the fixture photo has been attached.
update public.listings set status = 'approved'
where id = 'bf000000-0000-4000-8000-000000000001';

insert into storage.objects (bucket_id, name, owner)
values (
  'listing-review',
  'af000000-0000-4000-8000-00000000000a/bf000000-0000-4000-8000-000000000001/multimeter.png',
  'af000000-0000-4000-8000-00000000000a'
);

-- A real request blocks permanent deletion. Set the requester claim for the
-- normal request trigger; the request remains after later admin actions.
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
insert into public.requests (listing_id, requester_id, owner_id, request_type)
values ('bf000000-0000-4000-8000-000000000002', 'af000000-0000-4000-8000-00000000000b', 'af000000-0000-4000-8000-00000000000a', 'sell');

select ok(
  has_function_privilege('anon', 'public.admin_return_reported_listing_for_edits(uuid,text)', 'EXECUTE') = false
  and has_function_privilege('authenticated', 'public.admin_return_reported_listing_for_edits(uuid,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_get_listing_report_details(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_delete_reported_listing(uuid,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_get_listing_deletion_cleanup(uuid)', 'EXECUTE'),
  'Moderation actions are callable by authenticated users but protected by admin checks'
);

-- ===== Non-admin refusal =====
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $sql$select public.admin_return_reported_listing_for_edits('cf000000-0000-4000-8000-000000000001', 'Add item photos')$sql$,
  '42501',
  'Only admins can request listing corrections',
  'A reporter cannot perform a moderation action'
);

select throws_ok(
  $sql$select * from public.admin_get_listing_report_details('cf000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'Only admins can review listing report evidence',
  'A reporter cannot open admin-only listing evidence'
);

select throws_ok(
  $sql$select public.admin_get_listing_deletion_cleanup('cf000000-0000-4000-8000-000000000001')$sql$,
  '42501',
  'Only admins can retry listing photo cleanup',
  'A reporter cannot access private photo-cleanup paths'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;

-- ===== Evidence and correction =====
select is(
  (select listing_title || '|' || listing_status || '|' || photo_count::text || '|' || seller_name
   from public.admin_get_listing_report_details('cf000000-0000-4000-8000-000000000001')),
  'Digital Multimeter|approved|1|Moderation Seller',
  'Admins can open a report and inspect the associated listing and photo evidence'
);

select lives_ok(
  $sql$select public.admin_return_reported_listing_for_edits('cf000000-0000-4000-8000-000000000001', 'Add clear, recent photos of the actual item before resubmitting for approval.')$sql$,
  'An admin can unpublish a reported listing and require a specific correction'
);

reset role;
select is(
  (select status || '|' || rejection_reason from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  'rejected|Add clear, recent photos of the actual item before resubmitting for approval.',
  'The listing leaves public view and the seller-facing correction reason is saved'
);

select is(
  (select previous_status || '|' || new_status || '|' || reason
   from public.listing_moderation_log where listing_id = 'bf000000-0000-4000-8000-000000000001'),
  'approved|rejected|Add clear, recent photos of the actual item before resubmitting for approval.',
  'The corrective action is recorded in the moderation audit log'
);

select is(
  (select kind || '|' || body from public.notifications
   where user_id = 'af000000-0000-4000-8000-00000000000a' and kind = 'listing_rejected'),
  'listing_rejected|Digital Multimeter: Add clear, recent photos of the actual item before resubmitting for approval.',
  'The seller receives the correction reason in an in-app notification'
);

select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_return_reported_listing_for_edits('cf000000-0000-4000-8000-000000000001', 'Add clear, recent photos of the actual item before resubmitting for approval.')$sql$,
  'Retrying the same corrective action is safe'
);
reset role;
select is(
  (select count(*)::int::text || '|' || (select count(*)::int from public.notifications where user_id = 'af000000-0000-4000-8000-00000000000a' and kind = 'listing_rejected')::text
   from public.listing_moderation_log where listing_id = 'bf000000-0000-4000-8000-000000000001'),
  '1|1',
  'A repeated corrective action creates no duplicate audit row or notification'
);

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is(
  (select count(*)::int from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  0,
  'A returned listing is no longer visible in public listing reads'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select rejection_reason from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  'Add clear, recent photos of the actual item before resubmitting for approval.',
  'The seller can see the correction reason on their own listing'
);
select lives_ok(
  $sql$update public.listings set description = 'Updated description and clear item photos added.' where id = 'bf000000-0000-4000-8000-000000000001'$sql$,
  'The seller can edit a returned listing'
);
select lives_ok(
  $sql$select test_support.submit_listing_for_review('bf000000-0000-4000-8000-000000000001')$sql$,
  'The seller confirms the fee and resubmits the corrected listing for approval'
);
reset role;
select is(
  (select status || '|' || coalesce(rejection_reason, '') from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  'pending|',
  'Resubmission returns the listing to review and clears the old correction reason'
);

select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select count(*)::int from public.admin_list_listing_reports('open') where id = 'cf000000-0000-4000-8000-000000000001'),
  0,
  'Seller resubmission removes the report from the active Reports queue'
);
select is(
  (select status || '|' || reason || '|' || coalesce(details, '') || '|' || resolved_by::text || '|' || (resolved_at is not null)::text || '|' || resolution_note
   from public.admin_list_listing_reports('resolved') where id = 'cf000000-0000-4000-8000-000000000001'),
  'resolved|misleading|No clear photo of the item.|af000000-0000-4000-8000-00000000000a|true|Seller corrected and resubmitted this listing for admin approval.',
  'The original report and a resubmission audit note remain available in resolved history'
);
reset role;

-- ===== Permanent delete safeguards =====
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$select public.admin_delete_reported_listing('cf000000-0000-4000-8000-000000000002', 'Policy violation')$sql$,
  '22023',
  'This listing has request history and cannot be permanently deleted. Use the corrective action to hide it instead.',
  'A listing with request history cannot be permanently deleted'
);
reset role;
select is(
  (select count(*)::int from public.listings where id = 'bf000000-0000-4000-8000-000000000002'),
  1,
  'A blocked deletion leaves the request-backed listing intact'
);
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $sql$select public.admin_get_listing_deletion_cleanup('cf000000-0000-4000-8000-000000000001')$sql$,
  'P0002',
  'The reported listing has no permanent-deletion cleanup record',
  'Photo cleanup cannot be retried before permanent deletion'
);
reset role;

-- ===== Confirmed permanent delete with retained report/audit history =====
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_delete_reported_listing('cf000000-0000-4000-8000-000000000001', 'Prohibited item confirmed after admin review.')$sql$,
  'An admin can permanently delete a report-linked listing with a reason'
);
reset role;

select is(
  (select count(*)::int from public.listings where id = 'bf000000-0000-4000-8000-000000000001'),
  0,
  'The listing row is permanently removed'
);
select is(
  (select (select count(*)::int from public.listing_reports where id = 'cf000000-0000-4000-8000-000000000001')::text || '|' || (select count(*)::int from public.listing_moderation_log where listing_id = 'bf000000-0000-4000-8000-000000000001')::text),
  '1|1',
  'The report and corrective moderation history remain linked by the historical listing UUID'
);
select is(
  (select listing_title || '|' || seller_id::text || '|' || deletion_reason || '|' || photo_storage_paths[1]
   from public.listing_deletion_log where listing_id = 'bf000000-0000-4000-8000-000000000001'),
  'Digital Multimeter|af000000-0000-4000-8000-00000000000a|Prohibited item confirmed after admin review.|af000000-0000-4000-8000-00000000000a/bf000000-0000-4000-8000-000000000001/multimeter.png',
  'The permanent-delete audit retains title, seller, reason and the photo-cleanup path'
);
select is(
  (select count(*)::int::text || '|' || count(listing_id)::text
   from public.notifications where user_id = 'af000000-0000-4000-8000-00000000000a' and kind in ('listing_rejected', 'listing_removed')),
  '2|0',
  'Seller notifications remain in history while their live listing links are cleared'
);

-- The retry manifest contains only the deleted listing's tombstoned photo path.
select set_config('request.jwt.claims', '{"sub":"af000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select (manifest->>'listing_id') || '|' || jsonb_array_length(manifest->'photo_storage_paths')::text || '|' || (manifest->>'storage_cleanup_complete')
   from (select public.admin_get_listing_deletion_cleanup('cf000000-0000-4000-8000-000000000001') as manifest) cleanup),
  'bf000000-0000-4000-8000-000000000001|1|false',
  'The admin photo-cleanup retry reads the recorded path without re-running deletion'
);

-- Supabase Storage intentionally rejects direct SQL deletes, even for an
-- admin. The browser's Storage API performs the removal; this test inspects
-- the RLS policy and the completion RPC independently.
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'listing_storage_delete_admin_deleted'
      and cmd = 'DELETE'
      and roles @> array['authenticated']::name[]
      and qual like '%is_admin%'
      and qual like '%listing_deletion_log%'
      and qual like '%photo_storage_paths%'
      and qual like '%storage_cleanup_completed_at%'
  ),
  'Storage API deletion is restricted to admins and recorded, pending-cleanup paths'
);
reset role;
select is(
  (select count(*)::int from storage.objects where name = 'af000000-0000-4000-8000-00000000000a/bf000000-0000-4000-8000-000000000001/multimeter.png'),
  1,
  'A photo remains recorded until Storage API cleanup is confirmed'
);
set local role authenticated;
select lives_ok(
  $sql$select public.admin_complete_listing_deletion_cleanup('bf000000-0000-4000-8000-000000000001')$sql$,
  'The admin can record completion after Storage API cleanup succeeds'
);
select is(
  (select (manifest->>'listing_id') || '|' || jsonb_array_length(manifest->'photo_storage_paths')::text || '|' || (manifest->>'storage_cleanup_complete')
   from (select public.admin_get_listing_deletion_cleanup('cf000000-0000-4000-8000-000000000001') as manifest) cleanup),
  'bf000000-0000-4000-8000-000000000001|0|true',
  'A completed cleanup retry returns no photo paths'
);

select is(
  (select listing_title || '|' || listing_status || '|' || reporter_name || '|' || listing_deleted::text || '|' || storage_cleanup_complete::text
   from public.admin_list_listing_reports('resolved') where id = 'cf000000-0000-4000-8000-000000000001'),
  'Digital Multimeter|deleted|Moderation Reporter|true|true',
  'Resolved history keeps deleted report context and restores reporter identity from Auth metadata'
);
select is(
  (select listing_status || '|' || photo_count::text || '|' || listing_deleted::text
   from public.admin_get_listing_report_details('cf000000-0000-4000-8000-000000000001')),
  'deleted|0|true',
  'Deleted reports remain reviewable as historical evidence without exposing removed listing content'
);
select lives_ok(
  $sql$select public.admin_delete_reported_listing('cf000000-0000-4000-8000-000000000001', null)$sql$,
  'A confirmed delete can be safely retried after storage cleanup'
);
reset role;
select is(
  (select (select count(*)::int from public.listing_deletion_log where listing_id = 'bf000000-0000-4000-8000-000000000001')::text || '|' || (select count(*)::int from public.notifications where user_id = 'af000000-0000-4000-8000-00000000000a' and kind = 'listing_removed')::text),
  '1|1',
  'A deletion retry creates no duplicate tombstone or seller notification'
);

select * from finish();
rollback;
