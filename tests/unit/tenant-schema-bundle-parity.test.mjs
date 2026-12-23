import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * `src/server/tenant/schema.generated.ts` is what the serverless provisioning
 * runtime applies to every NEW church database. It is produced from
 * `db/tenant/*.sql` by `npm run db:bundle-tenant-schema`; if a migration file is
 * added or edited without regenerating it, new churches silently miss that
 * migration. These tests fail until the bundle is regenerated.
 */
const dir = resolve(process.cwd(), 'db/tenant');
const files = readdirSync(dir)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const normalize = (sql) => sql.replace(/\r\n/g, '\n');

test('the bundled tenant schema lists exactly the migration files on disk', async () => {
  const { TENANT_MIGRATIONS } = await import('../../src/server/tenant/schema.generated.ts');
  assert.deepEqual(
    TENANT_MIGRATIONS.map((entry) => entry.name),
    files,
    'schema.generated.ts is stale: run `npm run db:bundle-tenant-schema`',
  );
});

test('every bundled migration has the same SQL as its file', async () => {
  const { TENANT_MIGRATIONS } = await import('../../src/server/tenant/schema.generated.ts');
  const bundled = new Map(TENANT_MIGRATIONS.map((entry) => [entry.name, entry.sql]));
  for (const name of files) {
    const onDisk = normalize(readFileSync(resolve(dir, name), 'utf8'));
    assert.ok(bundled.has(name), `${name} is missing from schema.generated.ts`);
    assert.equal(
      normalize(bundled.get(name)),
      onDisk,
      `${name} differs from its bundled copy: run \`npm run db:bundle-tenant-schema\``,
    );
  }
});

test('the media-metadata migration registers itself in the tenant ledger', () => {
  const sql = readFileSync(resolve(dir, '025_media_metadata.sql'), 'utf8');
  assert.match(
    sql,
    /INSERT INTO "tenant_migrations" \("name"\) VALUES \('025_media_metadata'\)\s+ON CONFLICT \("name"\) DO NOTHING;/,
  );
  // Additive only: it must never drop or delete data.
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE\s+FROM)\b/i);
});
