#!/usr/bin/env node
/**
 * Verify an existing church database and, only when explicitly requested,
 * apply migration 020 after confirming its identity, history, and backup.
 * New tenant databases are provisioned through the generated schema bundle.
 *
 * Read-only:
 *   node scripts/migrate-tenant.mjs --url <connection> --church-id <uuid> --slug <slug>
 * Apply:
 *   node scripts/migrate-tenant.mjs --url <connection> --church-id <uuid> --slug <slug> \
 *     --migration 020_class_leader_approval --apply --backup-reference <snapshot-id> \
 *     --confirm-tenant-migration
 *
 * The connection URL is never loaded from local .env files or printed.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { neon } from '@neondatabase/serverless';
import { isSamePostgresDatabase } from './lib/postgres-url.mjs';
import { splitStatements } from './lib/sql-split.mjs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const option = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const url = option('--url')?.trim() || process.env.TENANT_DATABASE_URL?.trim();
const expectedChurchId = option('--church-id')?.trim();
const expectedSlug = option('--slug')?.trim().toLowerCase();
const requestedMigration = option('--migration')?.trim().replace(/\.sql$/i, '');
const apply = process.argv.includes('--apply');
const confirm = process.argv.includes('--confirm-tenant-migration');
const backupReference = option('--backup-reference')?.trim();

if (!url) fail('Provide an explicit --url or TENANT_DATABASE_URL. No local .env fallback is permitted.');
if (!expectedChurchId || !/^[0-9a-f-]{36}$/i.test(expectedChurchId)) {
  fail('--church-id must match the church UUID from the platform registry.');
}
if (!expectedSlug || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(expectedSlug)) {
  fail('--slug must match the church slug from the platform registry.');
}
if (requestedMigration && requestedMigration !== '020_class_leader_approval') {
  fail('This existing-tenant rollout supports only 020_class_leader_approval.');
}
if (apply && !requestedMigration) {
  fail('Applying an existing tenant migration requires --migration 020_class_leader_approval.');
}
if (apply && (!confirm || !backupReference)) {
  fail('Apply requires --confirm-tenant-migration and a verified --backup-reference.');
}
if (!apply && !process.argv.includes('--check')) {
  console.log('Read-only mode. Pass --apply only after confirming the tenant backup and target.');
}

let parsedUrl;
try {
  parsedUrl = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsedUrl.protocol) || !parsedUrl.pathname || parsedUrl.pathname === '/') {
    throw new Error('invalid');
  }
} catch {
  fail('The tenant target must be a PostgreSQL connection URL.');
}

const platformUrl = process.env.PLATFORM_DATABASE_URL?.trim();
if (platformUrl && isSamePostgresDatabase(url, platformUrl)) {
  fail('The tenant URL resolves to the platform database. Refusing tenant migration.');
}

const sql = neon(url);
const dir = resolve(process.cwd(), 'db/tenant');
const files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
const nameWithoutExtension = (name) => name.replace(/\.sql$/i, '');
const priorFiles = files.filter((name) => {
  const version = Number(name.slice(0, 3));
  return version >= 3 && version <= 19;
});
const targetFile = '020_class_leader_approval.sql';

try {
  const tableRows = await sql.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])`,
    [['tenant_identity', 'tenant_migrations', 'users', 'servants', 'classes']],
  );
  const tables = new Set(tableRows.map((row) => row.table_name));
  const missingTables = ['tenant_identity', 'tenant_migrations', 'users', 'servants', 'classes']
    .filter((name) => !tables.has(name));
  if (missingTables.length > 0) {
    fail(`Tenant schema is not ready for migration 020; missing required tables: ${missingTables.join(', ')}.`);
  }

  const identities = await sql.query(
    `SELECT "churchId", "slug" FROM "tenant_identity" LIMIT 2`,
  );
  if (
    identities.length !== 1 ||
    String(identities[0].churchId).toLowerCase() !== expectedChurchId.toLowerCase() ||
    String(identities[0].slug).toLowerCase() !== expectedSlug
  ) {
    fail('Tenant identity does not match the church registry target. Refusing migration.');
  }

  const historyRows = await sql.query(
    `SELECT "name" FROM "tenant_migrations" ORDER BY "name"`,
  );
  const applied = new Set(historyRows.map((row) => nameWithoutExtension(String(row.name))));
  const missingHistory = priorFiles
    .map(nameWithoutExtension)
    .filter((name) => !applied.has(name));
  if (missingHistory.length > 0) {
    fail(`Tenant migration history is incomplete through 019: ${missingHistory.join(', ')}.`);
  }

  const targetName = nameWithoutExtension(targetFile);
  const migrationTableRows = await sql.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'class_leadership_requests'`,
  );
  const requestTableExists = migrationTableRows.length === 1;
  const indexRows = await sql.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = ANY($1::text[])`,
    [['UQ_class_leadership_requests_pending', 'IDX_class_leadership_requests_queue']],
  );
  const existingIndexes = new Set(indexRows.map((row) => row.indexname));
  const targetRecorded = applied.has(targetName);

  if (!apply) {
    console.log('Tenant identity verified against the supplied church registry values.');
    console.log('Tenant migration history through 019 is complete.');
    if (targetRecorded && requestTableExists && existingIndexes.size === 2) {
      console.log('Migration 020 is recorded and its table and indexes are present.');
    } else if (targetRecorded || requestTableExists || existingIndexes.size > 0) {
      console.error('Migration 020 history and schema are inconsistent; manual review is required.');
      process.exitCode = 1;
    } else {
      console.log('Migration 020 is pending.');
    }
    process.exit();
  }

  if (targetRecorded) {
    if (!requestTableExists || existingIndexes.size !== 2) {
      fail('Migration 020 is recorded but its schema is incomplete; refusing to reapply it.');
    }
    console.log('Migration 020 is already recorded and verified; no changes made.');
    process.exit(0);
  }
  if (requestTableExists || existingIndexes.size > 0) {
    fail('Migration 020 has partial or untracked schema objects; refusing to reapply it.');
  }

  const migrationSql = readFileSync(resolve(dir, targetFile), 'utf8');
  const statements = splitStatements(migrationSql);
  await sql.transaction(statements.map((statement) => sql.query(statement)));

  const [verifiedHistory] = await sql.query(
    `SELECT EXISTS (
       SELECT 1 FROM "tenant_migrations" WHERE "name" = $1
     ) AS "applied"`,
    [targetName],
  );
  const [verifiedTable] = await sql.query(
    `SELECT to_regclass('public.class_leadership_requests') IS NOT NULL AS "present"`,
  );
  const verifiedIndexes = await sql.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = ANY($1::text[])`,
    [['UQ_class_leadership_requests_pending', 'IDX_class_leadership_requests_queue']],
  );
  if (verifiedHistory?.applied !== true || verifiedTable?.present !== true || verifiedIndexes.length !== 2) {
    fail('Migration 020 did not pass post-application verification. Preserve the database and investigate.');
  }

  console.log('Migration 020 applied and verified for the registry-matched tenant.');
  console.log('Operator confirmed a recoverable backup before the migration.');
} catch (error) {
  console.error(
    'Tenant migration check or apply failed:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  process.exitCode = 1;
}
