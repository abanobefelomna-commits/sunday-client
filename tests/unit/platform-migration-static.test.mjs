import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('platform migration runner never falls back to the tenant database', () => {
  const source = read('scripts/migrate-platform.mjs');

  assert.match(source, /PLATFORM_DATABASE_URL/);
  assert.match(source, /Refusing to fall back to a tenant database/);
  assert.match(source, /isSamePostgresDatabase\(url, tenantUrl\)/);
  assert.match(source, /Refusing to create platform tables inside tenant data/);
  assert.match(source, /--check/);
  assert.match(source, /sql\.transaction/);
  assert.match(source, /REQUIRED_PLATFORM_TABLES/);
  assert.doesNotMatch(source, /loadEnv\s*\(|dotenv\/config|readFileSync\([^)]*\.env/);
  assert.doesNotMatch(source, /DROP\s+(TABLE|DATABASE|SCHEMA)/i);
  assert.doesNotMatch(source, /TRUNCATE/i);
  assert.doesNotMatch(source, /createParentIfNotExists/i);
});

test('platform migration runner is idempotent through recorded history', () => {
  const source = read('scripts/migrate-platform.mjs');

  assert.match(source, /platform_migrations/);
  assert.match(source, /ON CONFLICT \("name"\) DO UPDATE/);
  assert.match(source, /const migrationName = \(file\) => file\.replace\(\/\\\.sql\$\/i, ''\)/);
  assert.match(source, /const isApplied = \(file\) => applied\.has\(file\) \|\| applied\.has\(migrationName\(file\)\)/);
  assert.doesNotMatch(source, /process\.argv\.includes\('\-\-force'\)/);
  assert.match(source, /Skipping already applied platform/);
});

test('existing tenant migration runner verifies identity and history before migrations 018-020', () => {
  const source = read('scripts/migrate-tenant.mjs');
  const migration = read('db/tenant/020_class_leader_approval.sql');
  const bundle = read('src/server/tenant/schema.generated.ts');

  assert.match(source, /TENANT_DATABASE_URL/);
  assert.doesNotMatch(source, /loadEnv\s*\(|dotenv\/config|readFileSync\([^)]*\.env/);
  assert.match(source, /--church-id/);
  assert.match(source, /--slug/);
  assert.match(source, /version >= 3 && version <= 17/);
  assert.match(source, /018_branding_news_synaxarium/);
  assert.match(source, /019_upgrade_v2/);
  assert.match(source, /020_class_leader_approval/);
  assert.match(source, /--backup-reference/);
  assert.match(source, /--confirm-tenant-migration/);
  assert.match(source, /sql\.transaction/);
  assert.doesNotMatch(source, /DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE|DELETE\s+FROM/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS "class_leadership_requests"/);
  assert.match(bundle, /"name": "020_class_leader_approval\.sql"/);
});

test('platform preflight is read-only', () => {
  const source = read('scripts/verify-platform-db.mjs');

  assert.doesNotMatch(
    source,
    /\b(INSERT\s+INTO|UPDATE\s+"|DELETE\s+FROM|DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\s+(TABLE\s+)?"|ALTER\s+TABLE)\b/i,
    'preflight must not contain write or schema-change statements',
  );
  assert.match(source, /information_schema\.tables/);
  assert.match(source, /tenant_identity/);
  assert.match(source, /fingerprintConnectionUrl/);
  assert.match(source, /--deep/);
  assert.doesNotMatch(source, /loadEnv\s*\(|dotenv\/config|readFileSync\([^)]*\.env/);
  assert.match(source, /EMAIL_DELIVERY_ENABLED/);
  assert.match(source, /Outbound email delivery remains disabled/);
  assert.match(source, /020_class_leader_approval/);
  assert.match(source, /migration history through 019 is incomplete/);
  assert.match(source, /021_privileged_role_requests/);
  assert.match(source, /028_role_decision_notifications/);
  assert.match(source, /migration 028 notification type constraint is incomplete/);
});

test('the platform schema inventory covers the registry tables', () => {
  const source = read('scripts/lib/platform-schema.mjs');
  const dir = resolve(process.cwd(), 'db/platform');
  const sql = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => read(`db/platform/${name}`))
    .join('\n');

  for (const table of [
    'platform_migrations',
    'churches',
    'tenant_connections',
    'platform_admins',
    'platform_settings',
    'privileged_role_requests',
  ]) {
    assert.match(source, new RegExp(`['"]${table}['"]`), `inventory is missing ${table}`);
    assert.match(
      sql,
      new RegExp(`CREATE TABLE IF NOT EXISTS "${table}"`),
      `schemas are missing ${table}`,
    );
  }

  assert.match(source, /REQUIRED_TENANT_COLUMNS/);
  assert.match(source, /nameKey/);
  assert.match(read('db/tenant/004_dynamic_classes.sql'), /ADD COLUMN IF NOT EXISTS "nameKey"/);
});

test('runtime platform resolution has no production tenant fallback', () => {
  const source = read('src/server/platform/config.ts');

  assert.match(source, /PLATFORM_DATABASE_URL_MISSING/);
  assert.match(source, /PLATFORM_DATABASE_URL_SHARED/);
  assert.match(source, /!isProduction\(\)\s*&&\s*\n\s*process\.env\.ALLOW_SHARED_PLATFORM_DATABASE === 'true'/);
  assert.match(source, /isSamePostgresDatabase\(configured, tenantUrl\)/);
});
