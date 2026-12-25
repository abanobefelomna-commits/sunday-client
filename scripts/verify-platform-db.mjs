#!/usr/bin/env node
/**
 * Read-only preflight for the central platform database and runtime config.
 *
 * Verifies:
 * - PLATFORM_DATABASE_URL is explicit and separate from the tenant database.
 * - Required platform tables and columns exist.
 * - Migration history is readable.
 * - Church/tenant connection records and UUIDs are intact.
 * - Encrypted tenant URLs decrypt with TENANT_SECRET_KEY and match their
 *   stored fingerprint.
 * - Production authentication secrets are present.
 * - With --deep, tenant identity rows match the platform registry and tenant
 *   databases contain no platform tables.
 *
 * This script never writes to either database and never prints credentials.
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { neon } from '@neondatabase/serverless';
import {
  fingerprintConnectionUrl,
  isSamePostgresDatabase,
  parsePostgresUrl,
} from './lib/postgres-url.mjs';
import {
  REQUIRED_PLATFORM_COLUMNS,
  REQUIRED_PLATFORM_TABLES,
  REQUIRED_TENANT_COLUMNS,
} from './lib/platform-schema.mjs';

const deep = process.argv.includes('--deep');
const problems = [];
const warnings = [];
const fail = (message) => problems.push(message);
const warn = (message) => warnings.push(message);

function tenantEncryptionKey() {
  const configured = (process.env.TENANT_SECRET_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(configured)) return Buffer.from(configured, 'hex');
  const decoded = Buffer.from(configured, 'base64');
  if (decoded.length === 32) return decoded;
  if (configured.length >= 32) return createHash('sha256').update(configured).digest();
  return null;
}

function decryptTenantUrl(encoded, key) {
  const parts = String(encoded || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('unsupported tenant secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3], 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

const platformUrl = process.env.PLATFORM_DATABASE_URL?.trim() || '';
const tenantUrl =
  process.env.DATABASE_URL?.trim() || process.env.DATABASE_URL_UNPOOLED?.trim() || '';

if (!platformUrl) {
  fail('PLATFORM_DATABASE_URL is not set. The platform database must be named explicitly.');
} else {
  try {
    parsePostgresUrl(platformUrl, 'PLATFORM_DATABASE_URL');
    console.log('Platform database connection string is syntactically valid.');
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (tenantUrl && isSamePostgresDatabase(platformUrl, tenantUrl)) {
    fail('PLATFORM_DATABASE_URL resolves to the tenant database. Platform tables must not be created or queried there.');
  }
}

if (!tenantUrl) {
  warn('DATABASE_URL / DATABASE_URL_UNPOOLED is not set; tenant-side checks are limited.');
}

const requiredSecrets = [
  ['JWT_SECRET', 32],
  ['PLATFORM_JWT_SECRET', 32],
  ['OTP_SECRET', 32],
];
for (const [name, minLength] of requiredSecrets) {
  const value = process.env[name] || '';
  if (value.length < minLength) fail(`${name} must be set to at least ${minLength} characters in production.`);
}

const encryptionKey = tenantEncryptionKey();
if (!encryptionKey) {
  fail('TENANT_SECRET_KEY is missing or invalid; stored tenant connection URLs cannot be decrypted.');
}

if (process.env.ALLOW_SHARED_PLATFORM_DATABASE === 'true') {
  fail('ALLOW_SHARED_PLATFORM_DATABASE must not be enabled for the platform deployment.');
}
if (process.env.EMAIL_DELIVERY_ENABLED === 'true') {
  fail('EMAIL_DELIVERY_ENABLED must remain disabled until the official sender domain is configured.');
} else {
  console.log('Outbound email delivery remains disabled.');
}
if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
  warn('Resend sender configuration is incomplete; outbound email cannot be delivered.');
}

if (problems.length === 0) {
  const sql = neon(platformUrl);

  const tableRows = await sql.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [REQUIRED_PLATFORM_TABLES],
  );
  const tables = new Set(tableRows.map((row) => row.table_name));
  const missingTables = REQUIRED_PLATFORM_TABLES.filter((table) => !tables.has(table));
  if (missingTables.length > 0) {
    fail(`Missing required platform tables: ${missingTables.join(', ')}`);
  } else {
    console.log(`Required platform tables: ${REQUIRED_PLATFORM_TABLES.length}/${REQUIRED_PLATFORM_TABLES.length}`);
  }

  const columnTables = Object.keys(REQUIRED_PLATFORM_COLUMNS).filter((table) => tables.has(table));
  if (columnTables.length > 0) {
    const columnRows = await sql.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [columnTables],
    );
    const columnsByTable = new Map();
    for (const row of columnRows) {
      if (!columnsByTable.has(row.table_name)) columnsByTable.set(row.table_name, new Set());
      columnsByTable.get(row.table_name).add(row.column_name);
    }
    for (const [table, required] of Object.entries(REQUIRED_PLATFORM_COLUMNS)) {
      if (!tables.has(table)) continue;
      const present = columnsByTable.get(table) ?? new Set();
      const missing = required.filter((column) => !present.has(column));
      if (missing.length > 0) {
        fail(`Table "${table}" is missing required columns: ${missing.join(', ')}`);
      }
    }
  }

  if (tables.has('platform_migrations')) {
    const migrations = await sql.query(`SELECT "name" FROM "platform_migrations" ORDER BY "name"`);
    console.log(`Recorded platform migrations: ${migrations.map((row) => row.name).join(', ') || '(none)'}`);
    const appliedPlatformMigrations = new Set(
      migrations.map((row) => String(row.name).replace(/\.sql$/i, '')),
    );
    if (!appliedPlatformMigrations.has('021_privileged_role_requests')) {
      fail('Platform migration 021_privileged_role_requests is not recorded.');
    }
  }

  if (tables.has('churches')) {
    const [counts] = await sql.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE "status" = 'active')::int AS active
       FROM "churches" WHERE "status" <> 'archived'`,
    );
    console.log(`Churches: ${counts?.total ?? 0} (active: ${counts?.active ?? 0})`);
    if ((counts?.active ?? 0) === 0) warn('No active church is registered in the platform database.');

    const duplicateSlugs = await sql.query(
      `SELECT "slug", COUNT(*)::int AS count FROM "churches"
       GROUP BY "slug" HAVING COUNT(*) > 1`,
    );
    if (duplicateSlugs.length > 0) fail('Duplicate church slugs exist in the platform database.');

    const duplicateEmails = await sql.query(
      `SELECT lower("contactEmail") AS email, COUNT(*)::int AS count FROM "churches"
       WHERE "status" <> 'archived'
       GROUP BY lower("contactEmail") HAVING COUNT(*) > 1`,
    );
    if (duplicateEmails.length > 0) fail('Duplicate active church contact emails exist in the platform database.');

    if (tables.has('tenant_connections')) {
      const missingConnections = await sql.query(
        `SELECT c."id", c."slug" FROM "churches" c
         LEFT JOIN "tenant_connections" tc ON tc."churchId" = c."id"
         WHERE c."status" = 'active' AND tc."churchId" IS NULL`,
      );
      if (missingConnections.length > 0) {
        fail(`${missingConnections.length} active churches are missing tenant database connections.`);
      }
    }
  }

  if (tables.has('tenant_connections')) {
    const connections = await sql.query(
      `SELECT tc."churchId", tc."encryptedUrl", tc."urlFingerprint", tc."databaseName"
       FROM "tenant_connections" tc
       JOIN "churches" c ON c."id" = tc."churchId"
       WHERE c."status" = 'active'
       ORDER BY tc."churchId"`,
    );
    console.log(`Tenant connection records: ${connections.length}`);

    const churchRows = tables.has('churches')
      ? await sql.query(`SELECT "id", "slug" FROM "churches"`)
      : [];
    const churchById = new Map(churchRows.map((row) => [row.id, row]));

    for (let index = 0; index < connections.length; index += 1) {
      const connection = connections[index];
      const tenantLabel = `tenant ${index + 1}`;
      let decryptedUrl = null;
      if (encryptionKey) {
        try {
          decryptedUrl = decryptTenantUrl(connection.encryptedUrl, encryptionKey);
          if (fingerprintConnectionUrl(decryptedUrl) !== connection.urlFingerprint) {
            fail(`${tenantLabel}: stored tenant connection fingerprint does not match.`);
          }
          if (platformUrl && isSamePostgresDatabase(decryptedUrl, platformUrl)) {
            fail(`${tenantLabel}: tenant connection points at the platform database.`);
          }
          if (tenantUrl && !isSamePostgresDatabase(decryptedUrl, tenantUrl)) {
            warn(`${tenantLabel}: connection differs from the optional DATABASE_URL value.`);
          }
        } catch {
          fail(`${tenantLabel}: stored tenant connection could not be decrypted.`);
        }
      }

      if (deep && decryptedUrl) {
        try {
          const tenantSql = neon(decryptedUrl);
          const identity = await tenantSql.query(
            `SELECT "churchId", "slug" FROM "tenant_identity" LIMIT 1`,
          );
          if (!identity[0] || identity[0].churchId !== connection.churchId) {
            fail(`${tenantLabel}: tenant identity does not match the platform registry.`);
          } else {
            const church = churchById.get(connection.churchId);
            if (church && identity[0].slug && identity[0].slug !== church.slug) {
              fail(`${tenantLabel}: tenant slug does not match the platform registry.`);
            }
          }

          const platformTablesInTenant = await tenantSql.query(
            `SELECT table_name FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name IN ('churches', 'tenant_connections', 'platform_migrations')`,
          );
          if (platformTablesInTenant.length > 0) {
            fail(`${tenantLabel}: tenant database contains platform tables.`);
          }

          const operational = await tenantSql.query(
            `SELECT table_name FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
            [Object.keys(REQUIRED_TENANT_COLUMNS)],
          );
          const missingOperational = Object.keys(REQUIRED_TENANT_COLUMNS)
            .filter((table) => !operational.some((row) => row.table_name === table));
          if (missingOperational.length > 0) {
            fail(`${tenantLabel}: required operational tables are missing: ${missingOperational.join(', ')}.`);
          }

          const tenantColumns = await tenantSql.query(
            `SELECT table_name, column_name FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
            [Object.keys(REQUIRED_TENANT_COLUMNS)],
          );
          for (const [table, required] of Object.entries(REQUIRED_TENANT_COLUMNS)) {
            const present = new Set(
              tenantColumns.filter((row) => row.table_name === table).map((row) => row.column_name),
            );
            const missing = required.filter((column) => !present.has(column));
            if (missing.length > 0) {
              fail(`${tenantLabel}: table "${table}" is missing required columns: ${missing.join(', ')}.`);
            }
          }
          const migrationRows = await tenantSql.query(`SELECT "name" FROM "tenant_migrations"`);
          const appliedTenantMigrations = new Set(
            migrationRows.map((row) => String(row.name).replace(/\.sql$/i, '')),
          );
          const expectedTenantHistory = readdirSync(resolve(process.cwd(), 'db/tenant'))
            .filter((name) => name.endsWith('.sql'))
            .map((name) => name.replace(/\.sql$/i, ''))
            .filter((name) => {
              const version = Number(name.slice(0, 3));
              return version >= 3 && version <= 19;
            });
          const missingTenantHistory = expectedTenantHistory.filter((name) => !appliedTenantMigrations.has(name));
          if (missingTenantHistory.length > 0) {
            fail(`${tenantLabel}: migration history through 019 is incomplete.`);
          }
          if (!appliedTenantMigrations.has('020_class_leader_approval')) {
            fail(`${tenantLabel}: migration 020_class_leader_approval is not recorded.`);
          }
          const leadershipIndexes = await tenantSql.query(
            `SELECT indexname FROM pg_indexes
             WHERE schemaname = 'public'
               AND indexname = ANY($1::text[])`,
            [['UQ_class_leadership_requests_pending', 'IDX_class_leadership_requests_queue']],
          );
          if (leadershipIndexes.length !== 2) {
            fail(`${tenantLabel}: migration 020 indexes are incomplete.`);
          }
          if (!appliedTenantMigrations.has('028_role_decision_notifications')) {
            fail(`${tenantLabel}: migration 028_role_decision_notifications is not recorded.`);
          }
          const notificationTypeConstraint = await tenantSql.query(
            `SELECT pg_get_constraintdef(oid) AS "definition"
             FROM pg_constraint
             WHERE conrelid = to_regclass('public.notifications')
               AND conname = 'notifications_type_check'`,
          );
          if (!String(notificationTypeConstraint[0]?.definition ?? '').includes('role_decision')) {
            fail(`${tenantLabel}: migration 028 notification type constraint is incomplete.`);
          }
          console.log(`  ${tenantLabel}: connection, identity, history through 028, and required schema checked.`);
        } catch {
          fail(`Deep tenant verification failed for ${tenantLabel}.`);
        }
      }
    }
  }
}

if (warnings.length > 0) {
  console.warn('\nWarnings:');
  for (const warning of warnings) console.warn(`- ${warning}`);
}

if (problems.length > 0) {
  console.error('\nPreflight failed:');
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

console.log('\nPlatform database preflight passed.');
