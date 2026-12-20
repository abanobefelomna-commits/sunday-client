#!/usr/bin/env node
/**
 * Fixes the city of the founding church in the PLATFORM database.
 *
 * Default is a dry run: it only prints which rows would change.
 * Use --apply to write. Only rows whose city is exactly the old value are
 * touched, so running it twice is harmless.
 *
 * Usage (PowerShell, from the project root):
 *   node --env-file=.env scripts/fix-church-city.mjs
 *   node --env-file=.env scripts/fix-church-city.mjs --apply
 *
 * Never prints connection strings. Take a Neon backup before --apply.
 */
import { neon } from '@neondatabase/serverless';

const OLD_CITY = 'القاهرة';
const NEW_CITY = 'قرية نزلة فرج الله';
const FOUNDING_CHURCH_ID = 'c0000000-0000-4000-8000-000000000001';
const apply = process.argv.includes('--apply');

const url = (process.env.PLATFORM_DATABASE_URL || '').trim();
if (!url) {
  console.error('PLATFORM_DATABASE_URL is required (run with: node --env-file=.env ...)');
  process.exit(1);
}

const sql = neon(url);
const rows = await sql.query(
  `SELECT "id", "slug", "name", "city" FROM "churches"
   WHERE "id" = $1 OR ("city" = $2 AND "name" LIKE '%العذراء%')
   ORDER BY "createdAt"`,
  [FOUNDING_CHURCH_ID, OLD_CITY],
);

if (rows.length === 0) {
  console.log('No matching church found. Nothing to do.');
  process.exit(0);
}

for (const row of rows) {
  console.log(`- ${row.name} | slug=${row.slug} | city="${row.city ?? ''}"`);
}

const targets = rows.filter((row) => row.city === OLD_CITY);
if (targets.length === 0) {
  console.log(`No row has city "${OLD_CITY}". Nothing to change.`);
  process.exit(0);
}

if (!apply) {
  console.log(`\nDry run: ${targets.length} row(s) would change to "${NEW_CITY}". Re-run with --apply.`);
  process.exit(0);
}

const updated = await sql.query(
  `UPDATE "churches" SET "city" = $1, "updatedAt" = now()
   WHERE "id" = ANY($2::uuid[]) AND "city" = $3
   RETURNING "slug", "city"`,
  [NEW_CITY, targets.map((row) => row.id), OLD_CITY],
);
console.log(`\nUpdated ${updated.length} row(s):`);
for (const row of updated) console.log(`- ${row.slug} -> "${row.city}"`);
