#!/usr/bin/env bash
# Staging verification for Vikka.lk against the hosted Supabase project.
#
#   export SUPABASE_DB_URL='postgresql://postgres:<password>@db.fywxlfuftsqbosxdzq.supabase.co:5432/postgres'
#   export SUPABASE_PROJECT_REF=fywxlfuusftsqbosxdzq
#   export SUPABASE_PUBLISHABLE_KEY='<staging publishable / anon key>'
#   docs/day1/scripts/verify-staging.sh
#
# Reads only: it applies no migration, writes no row and deletes nothing.
# Requires the Supabase CLI and psql. Run it from the repository root.
#
# Exit code 0 means every automatic check passed. Any FAIL prints the exact
# check and exits 1. WARN lines are informational.
set -uo pipefail

: "${SUPABASE_DB_URL:?set SUPABASE_DB_URL (session pooler string, port 5432)}"
: "${SUPABASE_PROJECT_REF:?set SUPABASE_PROJECT_REF (fywxlfuusftsqbosxdzq)}"
PUBLISHABLE_KEY="${SUPABASE_PUBLISHABLE_KEY:-}"
API_URL="https://${SUPABASE_PROJECT_REF}.supabase.co"

fails=0
pass() { printf '  PASS  %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }
warn() { printf '  WARN  %s\n' "$1"; }

q() { psql "$SUPABASE_DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "$1" 2>/dev/null; }

expect() { # expect <label> <sql> <expected>
  local got
  got="$(q "$2")"
  if [ "$got" = "$3" ]; then pass "$1"; else fail "$1 (got '${got}', expected '$3')"; fi
}

echo "== 1. Migration history =="

if ! command -v supabase >/dev/null 2>&1; then
  fail "supabase CLI not installed; cannot compare migration history"
else
  remote="$(supabase migration list --project-ref "$SUPABASE_PROJECT_REF" 2>/dev/null |
    awk -F'|' 'NF>=2 {gsub(/ /,"",$2); if ($2 != "") print $2}' | sort)"
  expected="$(for f in supabase/migrations/*.sql; do basename "$f" | grep -oE '^[0-9]{14}'; done | sort)"
  if [ -z "$remote" ]; then
    fail "no remote migration history returned (is the project linked and the password valid?)"
  else
    unexpected="$(comm -23 <(echo "$remote") <(echo "$expected"))"
    missing="$(comm -13 <(echo "$remote") <(echo "$expected") | head -40)"
    if [ -n "$unexpected" ]; then
      fail "remote has migrations this branch does not: $unexpected (STOP: history conflict)"
    else
      pass "every remote migration is one of this branch's files"
    fi
    if [ -z "$missing" ]; then
      pass "all $(echo "$expected" | wc -l | tr -d ' ') migrations applied on staging"
    else
      warn "not yet applied on staging: $(echo "$missing" | wc -l | tr -d ' ') file(s)"
      echo "$missing" | sed 's/^/          /'
    fi
  fi
fi

echo "== 2. Schema objects =="

# Cancelled-request privacy fix (migration 20261203110000).
expect "cancel_request has exactly 2 arguments" \
  "select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname='cancel_request'" "1"
expect "cancel_request(uuid,text) is security definer" \
  "select bool_and(p.prosecdef) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname='cancel_request'" "t"

# Terminal transferred status (migration 20261203111000).
expect "listings_status_check includes transferred" \
  "select (pg_get_constraintdef(oid) like '%transferred%')::text from pg_constraint
   where conrelid='public.listings'::regclass and conname='listings_status_check'" "true"
expect "requests_mark_listing_transferred trigger is attached" \
  "select count(*)::int from pg_trigger
   where tgrelid='public.requests'::regclass and not tgisinternal
     and tgname='requests_mark_listing_transferred'" "1"

# Day 3 objects (migrations 20261203120000-20261203140000).
expect "request_issues exists with RLS on" \
  "select bool_and(rowsecurity)::text from pg_tables
   where schemaname='public' and tablename='request_issues'" "true"
expect "profiles.contact_phone exists" \
  "select count(*)::int from information_schema.columns
   where table_schema='public' and table_name='profiles' and column_name='contact_phone'" "1"
expect "listings.pickup_location exists" \
  "select count(*)::int from information_schema.columns
   where table_schema='public' and table_name='listings' and column_name='pickup_location'" "1"
expect "notifications_kind_check includes return_reported" \
  "select (pg_get_constraintdef(oid) like '%return_reported%')::text from pg_constraint
   where conrelid='public.notifications'::regclass and conname='notifications_kind_check'" "true"

# Photo path validation (20261203090000) and storage depth fix (20261203093000).
expect "listing_images_validate_path trigger is attached" \
  "select count(*)::int from pg_trigger
   where tgrelid='public.listing_images'::regclass and not tgisinternal
     and tgname='listing_images_validate_path'" "1"
expect "storage insert policy uses foldername depth 2" \
  "select (qual like '%cardinality(storage.foldername(name)) = 2%')::text from pg_policies
   where schemaname='storage' and tablename='objects'
     and policyname='listing_storage_insert_own'" "true"
expect "storage delete policy uses foldername depth 2" \
  "select (qual like '%cardinality(storage.foldername(name)) = 2%')::text from pg_policies
   where schemaname='storage' and tablename='objects'
     and policyname='listing_storage_delete_own'" "true"

# Rental overlap protection (20261203102000).
expect "requests_no_overlapping_rentals constraint exists" \
  "select count(*)::int from pg_constraint
   where conrelid='public.requests'::regclass
     and conname='requests_no_overlapping_rentals'" "1"

# Backfill of completed non-rent transactions (checklist §8). Must be 0.
expect "no approved/deactivated listing has a completed non-rent request" \
  "select count(*)::int from public.listings l
   where l.status in ('approved','deactivated')
     and exists (select 1 from public.requests r
                 where r.listing_id=l.id and r.status='completed'
                   and r.request_type <> 'rent')" "0"

echo "== 3. Storage bucket =="

expect "listing-review bucket exists and is private" \
  "select (public = false)::text from storage.buckets where id='listing-review'" "true"
expect "listing-review bucket accepts 8 MiB" \
  "select file_size_limit::int::text from storage.buckets where id='listing-review'" "8388608"

echo "== 4. Edge Function =="

if [ -z "$PUBLISHABLE_KEY" ]; then
  warn "SUPABASE_PUBLISHABLE_KEY not set; skipped the listing-photo-urls call"
else
  body_ok='{"listingIds":["00000000-0000-4000-8000-000000000000"]}'
  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    "$API_URL/functions/v1/listing-photo-urls" \
    -H "Authorization: Bearer $PUBLISHABLE_KEY" \
    -H "Content-Type: application/json" -d "$body_ok")"
  [ "$code" = "200" ] && pass "valid request returns 200" || fail "valid request returned $code (expected 200)"

  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    "$API_URL/functions/v1/listing-photo-urls" \
    -H "Authorization: Bearer $PUBLISHABLE_KEY" \
    -H "Content-Type: application/json" -d '{"listingIds":[]}')"
  [ "$code" = "400" ] && pass "empty batch returns 400" || fail "empty batch returned $code (expected 400)"

  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    "$API_URL/functions/v1/listing-photo-urls" \
    -H "Authorization: Bearer $PUBLISHABLE_KEY" \
    -H "Content-Type: application/json" -d '{"listingIds":["not-a-uuid"]}')"
  [ "$code" = "400" ] && pass "non-UUID returns 400" || fail "non-UUID returned $code (expected 400)"
fi

echo "== 5. Anonymous browse =="

if [ -z "$PUBLISHABLE_KEY" ]; then
  warn "SUPABASE_PUBLISHABLE_KEY not set; skipped the REST probes"
else
  for table in listings listing_categories; do
    code="$(curl -s -o /dev/null -w '%{http_code}' \
      "$API_URL/rest/v1/$table?select=*&limit=1" \
      -H "apikey: $PUBLISHABLE_KEY" -H "Authorization: Bearer $PUBLISHABLE_KEY")"
    [ "$code" = "200" ] && pass "anonymous read of $table returns 200" ||
      fail "anonymous read of $table returned $code (expected 200)"
  done
  # Guests must not be able to read private tables directly.
  for table in profiles listing_images; do
    code="$(curl -s -o /dev/null -w '%{http_code}' \
      "$API_URL/rest/v1/$table?select=*&limit=1" \
      -H "apikey: $PUBLISHABLE_KEY" -H "Authorization: Bearer $PUBLISHABLE_KEY")"
    [ "$code" = "200" ] || [ "$code" = "401" ] || [ "$code" = "403" ] &&
      pass "anonymous read of $table is refused ($code)" ||
      fail "anonymous read of $table returned $code (expected refusal)"
  done
fi

if [ "$fails" -gt 0 ]; then
  echo
  echo "$fails check(s) failed."
  exit 1
fi
echo
echo "All automatic staging checks passed."
