/**
 * Rental overlap protection under real concurrency.
 *
 * The local Supabase stand-in runs on PGlite, which has one connection and
 * serialises every request. That is fine for the other tests, but it cannot
 * show that two accepts of overlapping rental dates can never both succeed.
 * This test therefore starts a real PostgreSQL server (embedded-postgres),
 * applies the real migrations, and lets N independent connections accept
 * overlapping requests at the same moment.
 *
 *   npm run test:concurrency        (from tools/local-supabase)
 *
 * What must hold in every round:
 *   - exactly one accept succeeds;
 *   - every other accept fails with "Those rental dates are already booked";
 *   - the database holds one accepted request and no overlapping pair;
 *   - the requests that lost stay pending.
 *
 * A control round at the end removes the protection (drops the exclusion
 * constraint and uses a function without the lock) and shows that the same
 * race then produces several accepts. Without that control, "one accept" could
 * simply mean the connections were not really concurrent.
 */
import EmbeddedPostgres from "embedded-postgres";
import crypto from "node:crypto";
import os from "node:os";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { repoRoot } from "./bootstrap.ts";

const ROUNDS = 5;
const CONTENDERS = 8;
const port = 56000 + Math.floor(Math.random() * 2000);
const dataDir = await mkdtemp(path.join(os.tmpdir(), "vikka-concurrency-"));

const SELLER = "ad000000-0000-4000-8000-00000000000a";
// A requester can have only one open request per listing, so every round gets
// its own rental listing.
const rentListing = (round: number) => `bd000000-0000-4000-8000-0000000000${String(round).padStart(2, "0")}`;
const SELL_LISTING = "bd000000-0000-4000-8000-000000000006";
const CONTROL_LISTING = "bd000000-0000-4000-8000-000000000007";
const requester = (index: number) => `ad000000-0000-4000-8000-0000000000${(16 + index).toString(16)}`;

const claims = (userId: string) =>
  JSON.stringify({ sub: userId, role: "authenticated", aud: "authenticated" });

let failures = 0;
const check = (condition: boolean, description: string) => {
  console.log(`  ${condition ? "PASS" : "FAIL"}  ${description}`);
  if (!condition) failures += 1;
};

// A throwaway cluster: the password is generated for this run only and the
// server is removed again when the test ends.
const dbPassword = `vikka-${crypto.randomUUID()}`;

const server = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: os.userInfo().username,
  password: dbPassword,
  port,
  persistent: false,
});

const connectionString = `postgresql://${os.userInfo().username}:${dbPassword}@127.0.0.1:${port}/postgres`;

let admin: pg.Client | undefined;

try {
  await server.initialise();
  await server.start();

  admin = new pg.Client({ connectionString });
  // The server is shut down in "finally"; a client that is still open must not
  // crash the process on the way out.
  admin.on("error", () => undefined);
  await admin.connect();
  const query = admin.query.bind(admin);

  // ===== The real schema =====
  await query(await readFile(path.join(import.meta.dirname, "shims.sql"), "utf8"));
  const migrationsDir = path.join(repoRoot, "supabase", "migrations");
  const migrations = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();
  for (const file of migrations) {
    await query(await readFile(path.join(migrationsDir, file), "utf8"));
  }
  await query(await readFile(path.join(repoRoot, "supabase/tests/request-test-helpers.sql"), "utf8"));
  console.log(`# real PostgreSQL on port ${port}; applied ${migrations.length} migrations`);

  // ===== Fixture =====
  const users: Array<[string, string, string]> = [[SELLER, "conc.seller@student.cinec.edu", "Concurrency Seller"]];
  for (let index = 0; index < CONTENDERS; index += 1) {
    users.push([requester(index), `conc.requester.${index}@student.cinec.edu`, `Concurrency Requester ${index}`]);
  }
  for (const [id, email, name] of users) {
    await query(
      "insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3::jsonb)",
      [id, email, JSON.stringify({ full_name: name })],
    );
    await query("update public.profiles set registration_no = $2 where id = $1", [
      id,
      `TEST/CONC/${id.slice(-4).toUpperCase()}`,
    ]);
  }
  for (let round = 1; round <= ROUNDS; round += 1) {
    await query(
      `insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
       values ($1, $2, $3, (select id from public.categories where slug = 'cameras-accessories'), 'rent', 750, 'day', 'CINEC Campus', 'Good', 'approved')`,
      [rentListing(round), SELLER, `Concurrency camera ${round}`],
    );
  }
  await query(
    `insert into public.listings (id, seller_id, title, category_id, listing_type, price, price_period, location, condition, status)
     values
       ($1, $3, 'Concurrency calculator', (select id from public.categories where slug = 'calculators'), 'sell', 4500, null, 'Malabe', 'Good', 'approved'),
       ($2, $3, 'Control camera', (select id from public.categories where slug = 'cameras-accessories'), 'rent', 500, 'day', 'CINEC Campus', 'Good', 'approved')`,
    [SELL_LISTING, CONTROL_LISTING, SELLER],
  );

  /** A dedicated backend that acts as one signed-in user. */
  const openAs = async (userId: string): Promise<pg.Client> => {
    const client = new pg.Client({ connectionString });
    await client.connect();
    await client.query("set role authenticated");
    await client.query("select set_config('request.jwt.claims', $1, false)", [claims(userId)]);
    return client;
  };

  /** Creates one pending request per contender, each through its own connection. */
  const createRequests = async (listingId: string, start: string | null, end: string | null): Promise<string[]> => {
    const ids: string[] = [];
    for (let index = 0; index < CONTENDERS; index += 1) {
      const client = await openAs(requester(index));
      const result = await client.query<{ id: string }>(
        "select (test_support.submit_request($1, $2::date, $3::date, $4) ->> 'id') as id",
        [listingId, start, end, `Request ${index}`],
      );
      ids.push(result.rows[0].id);
      await client.end();
    }
    return ids;
  };

  /** Fires one accept per connection at the same moment and reports what happened. */
  const raceAccepts = async (requestIds: string[], accept: (client: pg.Client, id: string) => Promise<unknown>) => {
    const clients = await Promise.all(requestIds.map(() => openAs(SELLER)));
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Every connection is waiting at the barrier when it opens; releasing it
    // starts all accepts within microseconds of each other.
    const started = clients.map(async (client, index) => {
      await barrier;
      try {
        await accept(client, requestIds[index]);
        return { ok: true as const, code: "", message: "" };
      } catch (error) {
        const pgError = error as { code?: string; message?: string };
        return { ok: false as const, code: pgError.code ?? "", message: pgError.message ?? "" };
      }
    });
    release();
    const outcomes = await Promise.all(started);
    await Promise.all(clients.map((client) => client.end()));
    return outcomes;
  };

  const countWhere = async (listingId: string, statuses: string) => {
    const result = await query<{ n: number }>(
      `select count(*)::int as n from public.requests where listing_id = $1 and status in (${statuses})`,
      [listingId],
    );
    return result.rows[0].n;
  };
  const acceptedCount = (listingId: string) => countWhere(listingId, "'accepted', 'handed_over'");
  const pendingCount = (listingId: string) => countWhere(listingId, "'pending'");

  const overlappingPairs = async (listingId: string) => {
    const result = await query<{ n: number }>(
      `select count(*)::int as n
         from public.requests a
         join public.requests b
           on b.listing_id = a.listing_id and b.id > a.id
          and daterange(b.start_date, b.end_date, '[]') && daterange(a.start_date, a.end_date, '[]')
        where a.listing_id = $1
          and a.request_type = 'rent' and b.request_type = 'rent'
          and a.status in ('accepted', 'handed_over') and b.status in ('accepted', 'handed_over')`,
      [listingId],
    );
    return result.rows[0].n;
  };

  const protectedAccept = (client: pg.Client, id: string) =>
    client.query("select test_support.respond_to_request($1, 'accepted', null)", [id]);

  // ===== Rentals: overlapping dates =====
  console.log(`\n# ${ROUNDS} rounds, ${CONTENDERS} independent connections per round, same listing and dates`);
  for (let round = 1; round <= ROUNDS; round += 1) {
    const listingId = rentListing(round);
    const start = `2030-01-${String((round - 1) * 4 + 1).padStart(2, "0")}`;
    const end = `2030-01-${String((round - 1) * 4 + 3).padStart(2, "0")}`;
    const ids = await createRequests(listingId, start, end);
    const outcomes = await raceAccepts(ids, protectedAccept);
    const winners = outcomes.filter((outcome) => outcome.ok);
    const losers = outcomes.filter((outcome) => !outcome.ok);
    const refused = losers.filter((outcome) => outcome.message.includes("already booked"));

    console.log(`round ${round}: ${start} to ${end}`);
    check(winners.length === 1, `exactly one accept succeeded (${winners.length})`);
    check(
      refused.length === CONTENDERS - 1,
      `the other ${CONTENDERS - 1} accepts were refused as already booked (${refused.length})`,
    );
    check((await acceptedCount(listingId)) === 1, "the listing has one accepted request");
    check((await pendingCount(listingId)) === CONTENDERS - 1, "the requests that lost are still pending");
    check((await overlappingPairs(listingId)) === 0, "no two accepted rentals share a day");
  }

  // ===== A sale: one accepted request at a time =====
  console.log(`\n# sale listing, ${CONTENDERS} independent connections`);
  {
    const ids = await createRequests(SELL_LISTING, null, null);
    const outcomes = await raceAccepts(ids, protectedAccept);
    const winners = outcomes.filter((outcome) => outcome.ok);
    const refused = outcomes.filter(
      (outcome) => !outcome.ok && outcome.message.includes("already has an accepted request"),
    );
    check(winners.length === 1, `exactly one accept succeeded (${winners.length})`);
    check(refused.length === CONTENDERS - 1, `the other accepts were refused as already accepted (${refused.length})`);
    check((await acceptedCount(SELL_LISTING)) === 1, "the sale has one accepted request");
  }

  // ===== Control: the same race without the protection =====
  console.log("\n# control: exclusion constraint dropped, accept without the lock");
  await query("alter table public.requests drop constraint requests_no_overlapping_rentals");
  await query(`
    create or replace function public.respond_to_request_unprotected(p_request_id uuid)
    returns text
    language plpgsql
    security definer
    set search_path = ''
    as $$
    declare
      v_request public.requests%rowtype;
      v_listing public.listings%rowtype;
      v_days integer;
      v_price numeric(12,2);
    begin
      select * into v_request from public.requests where id = p_request_id;
      select * into v_listing from public.listings where id = v_request.listing_id;
      v_days := v_request.end_date - v_request.start_date;
      v_price := round(v_listing.price * v_days, 2);
      update public.requests
         set status = 'accepted',
             decided_at = now(),
             owner_agreed_at = coalesce(owner_agreed_at, now()),
             agreed_terms = jsonb_build_object('title', v_listing.title),
             agreed_price = v_price,
             rental_days = v_days
       where id = p_request_id;
      return 'accepted';
    end;
    $$;
    grant execute on function public.respond_to_request_unprotected(uuid) to authenticated;
  `);
  {
    const ids = await createRequests(CONTROL_LISTING, "2030-02-01", "2030-02-03");
    const outcomes = await raceAccepts(ids, (client, id) =>
      client.query("select public.respond_to_request_unprotected($1)", [id]),
    );
    const winners = outcomes.filter((outcome) => outcome.ok);
    const pairs = await overlappingPairs(CONTROL_LISTING);
    console.log(
      `  control: ${winners.length} of ${CONTENDERS} accepts succeeded, ${pairs} overlapping pair(s) stored`,
    );
    check(winners.length > 1, "without the protection several accepts succeed at once (the race is real)");
    check(pairs > 0, "without the protection overlapping rentals are stored");
  }
} finally {
  await admin?.end().catch(() => undefined);
  await server.stop().catch(() => undefined);
  await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
}

console.log(failures === 0 ? "\nAll concurrency checks passed." : `\n${failures} concurrency check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
