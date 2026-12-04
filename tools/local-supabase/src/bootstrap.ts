import { PGlite, types } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repository root (three levels up from tools/local-supabase/src). */
export const repoRoot = path.resolve(here, "..", "..", "..");

/** Splits a SQL script into statements, respecting quotes, comments and $$ bodies. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let buf = "";
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      const stop = end === -1 ? n : end + 1;
      buf += sql.slice(i, stop);
      i = stop;
      continue;
    }

    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      buf += sql.slice(i, stop);
      i = stop;
      continue;
    }

    if (ch === "'" || ch === '"') {
      let j = i + 1;
      buf += ch;
      while (j < n) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            buf += ch + ch;
            j += 2;
            continue;
          }
          buf += ch;
          j++;
          break;
        }
        buf += sql[j];
        j++;
      }
      i = j;
      continue;
    }

    if (ch === "$") {
      const match = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? n : end + tag.length;
        buf += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }

    if (ch === ";") {
      if (buf.trim()) out.push(buf.trim());
      buf = "";
      i++;
      continue;
    }

    buf += ch;
    i++;
  }

  if (buf.trim()) out.push(buf.trim());
  return out;
}

export type LocalDatabase = {
  db: PGlite;
  migrations: string[];
};

export type CreateDatabaseOptions = {
  /** Directory for a persistent database. Omit for an in-memory database. */
  dataDir?: string;
  /** Extra SQL applied after the migrations (test fixtures, pgTAP shim). */
  afterMigrations?: string[];
};

/**
 * Creates a local Postgres database with the Supabase stand-ins, then applies
 * every file in supabase/migrations in filename order.
 */
export async function createDatabase(
  options: CreateDatabaseOptions = {},
): Promise<LocalDatabase> {
  const config = {
    // btree_gist is the only extension the migrations create; PGlite has to be
    // told to load it before "create extension" can succeed.
    extensions: { btree_gist },
    // PostgREST sends a date column as "2026-12-06". PGlite would parse it
    // into a Date object, which JSON.stringify turns into a full timestamp.
    parsers: { [types.DATE]: (value: string) => value },
  };
  const db = options.dataDir ? new PGlite(options.dataDir, config) : new PGlite(config);

  await db.exec(await readFile(path.join(here, "shims.sql"), "utf8"));

  const migrationsDir = path.join(repoRoot, "supabase", "migrations");
  const migrations = (await readdir(migrationsDir))
    .filter((file) => file.endsWith(".sql"))
    .sort();

  // A persistent database keeps a record of the migrations it already has,
  // so restarting the server does not apply them a second time.
  await db.exec(`
    create table if not exists public._local_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
  `);
  const { rows: appliedRows } = await db.query<{ name: string }>(
    "select name from public._local_migrations",
  );
  const applied = new Set(appliedRows.map((row) => row.name));

  for (const file of migrations) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(migrationsDir, file), "utf8");
    try {
      await db.exec(sql);
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
    }
    await db.query("insert into public._local_migrations (name) values ($1)", [file]);
  }

  // Supabase only grants the service role what a migration or the dashboard
  // granted it: a role created by the platform starts with no table
  // privileges, and the listings migrations grant anon/authenticated only.
  // This harness used to "grant all ... to service_role" here, which hid a
  // real defect: on staging the listing-photo-urls Edge Function (which uses
  // the service key) failed with "permission denied for table listings" until
  // migration 20261204120000 granted the columns it needs. Do not reintroduce
  // a blanket grant; add the specific grant to a migration instead.
  await db.exec(`
    grant usage on schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant all on all functions in schema public to service_role;
  `);

  for (const sql of options.afterMigrations ?? []) {
    await db.exec(sql);
  }

  return { db, migrations };
}

export async function pgtapShimSql(): Promise<string> {
  return readFile(path.join(here, "pgtap-shim.sql"), "utf8");
}
