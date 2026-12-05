/**
 * Runs supabase/tests/*.test.sql on the local PGlite database.
 *
 *   npm run test:sql            (from tools/local-supabase)
 *   npm run test:sql -- requests   (only files whose name contains "requests")
 *
 * The same files run on a Supabase project that has pgTAP installed; here the
 * small stand-in in pgtap-shim.sql provides plan/ok/is/throws_ok/...
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createDatabase, pgtapShimSql, repoRoot, splitSql } from "./bootstrap.ts";

const filter = process.argv[2]?.toLowerCase() ?? "";

const fixtures = await readFile(path.join(import.meta.dirname, "fixtures.sql"), "utf8");

const { db, migrations } = await createDatabase({
  afterMigrations: [await pgtapShimSql(), fixtures, await readFile(path.join(repoRoot, "supabase/tests/request-test-helpers.sql"), "utf8")],
});

console.log(`# applied ${migrations.length} migrations`);
for (const migration of migrations) console.log(`#   ${migration}`);

const testsDir = path.join(repoRoot, "supabase", "tests");
const files = (await readdir(testsDir))
  .filter((file) => file.endsWith(".test.sql"))
  .filter((file) => file.toLowerCase().includes(filter))
  .sort();

let totalPass = 0;
let totalFail = 0;
let failedFiles = 0;

for (const file of files) {
  const sql = await readFile(path.join(testsDir, file), "utf8");
  const statements = splitSql(sql);

  await db.exec("select setval('pgtap_local.test_seq', 1, false)");
  await db.exec("set search_path = pgtap_local, public");

  console.log(`\n# ${file}`);
  let plan: number | null = null;
  let ran = 0;
  let passed = 0;
  let failed = 0;
  let error: string | null = null;

  for (const statement of statements) {
    let results;
    try {
      results = await db.exec(statement);
    } catch (statementError) {
      error = `statement failed: ${(statementError as Error).message}\n#   ${statement.slice(0, 160)}`;
      break;
    }

    for (const result of results) {
      for (const row of result.rows as Record<string, unknown>[]) {
        for (const value of Object.values(row)) {
          if (typeof value !== "string") continue;
          if (/^1\.\.\d+$/.test(value)) {
            plan = Number(value.slice(3));
            console.log(value);
          } else if (value.startsWith("ok ") || value.startsWith("not ok ")) {
            ran++;
            if (value.startsWith("not ok ")) failed++;
            else passed++;
            console.log(value);
          } else if (value.startsWith("#")) {
            console.log(value);
          }
        }
      }
    }
  }

  // A test file that dies mid-way leaves its transaction open; close it.
  await db.exec("rollback").catch(() => undefined);

  if (error) {
    console.log(`not ok - ${file} could not finish`);
    console.log(`# ${error}`);
    failed++;
  } else if (plan !== null && plan !== ran) {
    console.log(`not ok - ${file} planned ${plan} tests but ran ${ran}`);
    failed++;
  } else if (plan === null) {
    console.log(`not ok - ${file} has no plan`);
    failed++;
  }

  totalPass += passed;
  totalFail += failed;
  if (failed > 0) failedFiles++;
}

console.log(
  `\n# ${totalPass} passed, ${totalFail} failed, ${files.length} files (${failedFiles} with failures)`,
);

await db.close();
process.exit(totalFail > 0 ? 1 : 0);
