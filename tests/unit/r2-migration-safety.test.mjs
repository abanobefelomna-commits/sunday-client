import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  discoverTenantMigrationFiles,
  migrationNameFromFile,
  normalizeRequestedMigrations,
  validateRequestedMigrations,
} from '../../scripts/lib/tenant-migration-targets.mjs';
import {
  assertTenantIdentity,
  buildMigrationObjectKey,
  createInitialManifest,
  headMatchesExpected,
  isIdenticalDataUrl,
  isUuidLike,
  parseArgs,
  parseDataUrlImage,
  parseLinkedAvatarR2Ref,
  validateDatabaseTarget,
} from '../../scripts/migrate-media-to-r2.mjs';

const CHURCH_ID = '8f14e45f-ceea-4e7a-9c1a-2b3c4d5e6f70';
const OTHER_ID = '11111111-1111-4111-8111-111111111111';
const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

function readTenantTargetsFromRunner() {
  const source = read('scripts/migrate-tenant.mjs');
  const match = source.match(/const TARGETS = \[([\s\S]*?)\];/);
  assert.ok(match, 'TARGETS literal must remain visible to static checks');
  return [...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
}

test('tenant migration targets include 030 last and match the bundled SQL directory', () => {
  const targets = readTenantTargetsFromRunner();
  assert.equal(targets.at(-1), '030_news_service');
  assert.equal(targets.includes('029_r2_media_storage'), true);
  assert.equal(targets.includes('018_branding_news_synaxarium'), true);
  assert.equal(new Set(targets).size, targets.length);

  const files = readdirSync(resolve(process.cwd(), 'db/tenant')).filter((name) =>
    name.endsWith('.sql'),
  );
  const discovery = discoverTenantMigrationFiles(targets, files);
  assert.deepEqual(discovery, {
    allFiles: [...files].sort(),
    missingTargets: [],
    untrackedMigrations: [],
    orderedTargets: true,
    ok: true,
  });

  const source = read('scripts/migrate-tenant.mjs');
  assert.match(source, /discoverTenantMigrationFiles\(TARGETS, files\)/);
  assert.match(source, /name === '029_r2_media_storage'/);
  assert.match(source, /name === '030_news_service'/);
  assert.match(source, /IDX_news_service_created/);
  assert.match(source, /media_objects_provider_check/);
  assert.match(source, /media_objects_category_check/);
  assert.match(source, /media_objects_object_key_unique/);
  assert.match(source, /IDX_class_library_files_storage_key/);
  assert.match(source, /'storageProvider', 'storageKey', 'sha256'/);
  assert.match(source, /'content'/);
  assert.doesNotMatch(source, /DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE|DELETE\s+FROM/i);
});

test('migration target validation rejects unknown migrations and discovery catches drift', () => {
  const targets = readTenantTargetsFromRunner();
  assert.deepEqual(
    normalizeRequestedMigrations(['029_r2_media_storage.sql,021_nursery_class', ' 020_class_leader_approval ']),
    ['029_r2_media_storage', '021_nursery_class', '020_class_leader_approval'],
  );
  assert.deepEqual(
    validateRequestedMigrations(['029_r2_media_storage'], targets),
    ['029_r2_media_storage'],
  );
  assert.throws(
    () => validateRequestedMigrations(['999_unknown'], targets),
    /Unsupported existing-tenant migration: 999_unknown/,
  );

  const files = readdirSync(resolve(process.cwd(), 'db/tenant')).filter((name) =>
    name.endsWith('.sql'),
  );
  const missing = discoverTenantMigrationFiles(targets, files.filter((name) => !name.startsWith('029_')));
  assert.deepEqual(missing.missingTargets, ['029_r2_media_storage']);
  assert.equal(missing.ok, false);

  const untracked = discoverTenantMigrationFiles(targets, [...files, '031_new_feature.sql']);
  assert.deepEqual(untracked.untrackedMigrations, ['031_new_feature']);
  assert.equal(untracked.ok, false);

  const unordered = discoverTenantMigrationFiles(
    ['029_r2_media_storage', '018_branding_news_synaxarium'],
    files,
  );
  assert.equal(unordered.orderedTargets, false);
  assert.equal(unordered.ok, false);
  assert.equal(migrationNameFromFile('029_r2_media_storage.sql'), '029_r2_media_storage');
});

test('media migration CLI defaults to dry-run and requires explicit apply safeguards', () => {
  assert.throws(() => parseArgs([]), /--church-id/);
  assert.throws(() => parseArgs(['--church-id', 'not-a-uuid']), /--church-id/);
  assert.throws(() => parseArgs(['--church-id', CHURCH_ID, '--table', 'nope']), /Unknown --table/);
  assert.throws(() => parseArgs(['--church-id', CHURCH_ID, '--limit', '0']), /Invalid --limit/);

  const dryRun = parseArgs(['--church-id', CHURCH_ID.toUpperCase()]);
  assert.equal(dryRun.apply, false);
  assert.equal(dryRun.dryRun, true);
  assert.equal(dryRun.churchId, CHURCH_ID);
  assert.equal(dryRun.backupReference, null);

  assert.throws(
    () => parseArgs(['--apply', '--church-id', CHURCH_ID]),
    /--confirm/,
  );
  assert.throws(
    () => parseArgs(['--apply', '--confirm', '--church-id', CHURCH_ID]),
    /--backup-reference/,
  );

  const apply = parseArgs([
    '--apply',
    '--confirm',
    '--backup-reference',
    'br-tenant-backup-123',
    '--church-id',
    CHURCH_ID,
    '--table',
    'users',
    '--limit=25',
    '--manifest',
    'manifest.json',
  ]);
  assert.equal(apply.apply, true);
  assert.equal(apply.dryRun, false);
  assert.equal(apply.confirm, true);
  assert.equal(apply.backupReference, 'br-tenant-backup-123');
  assert.equal(apply.tableArg, 'users');
  assert.equal(apply.limit, 25);
  assert.equal(apply.manifestArg, 'manifest.json');

  const explicitDryRun = parseArgs([
    '--apply',
    '--dry-run',
    '--church-id',
    CHURCH_ID,
  ]);
  assert.equal(explicitDryRun.dryRun, true);
});

test('media migration rejects wrong database and mismatched tenant identity', () => {
  const url = validateDatabaseTarget({
    dbUrl: 'postgres://user:pass@ep-tenant.us-east-1.aws.neon.tech/neondb?sslmode=require',
    platformUrl: 'postgres://other:secret@ep-platform.us-east-1.aws.neon.tech/platform?sslmode=require',
  });
  assert.match(url, /ep-tenant/);

  assert.throws(() => validateDatabaseTarget({ dbUrl: '' }), /Missing DATABASE_URL/);
  assert.throws(() => validateDatabaseTarget({ dbUrl: 'mysql://x/y' }), /PostgreSQL/);
  assert.throws(
    () =>
      validateDatabaseTarget({
        dbUrl: 'postgres://user:pass@ep-shared-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require',
        platformUrl: 'postgres://other:secret@ep-shared.us-east-1.aws.neon.tech/neondb?sslmode=disable',
      }),
    /platform database/,
  );

  assert.equal(assertTenantIdentity([{ churchId: CHURCH_ID.toUpperCase() }], CHURCH_ID), CHURCH_ID);
  assert.throws(() => assertTenantIdentity([], CHURCH_ID), /uniquely resolve/);
  assert.throws(
    () => assertTenantIdentity([{ churchId: OTHER_ID }, { churchId: CHURCH_ID }], CHURCH_ID),
    /uniquely resolve/,
  );
  assert.throws(() => assertTenantIdentity([{ churchId: OTHER_ID }], CHURCH_ID), /does not match/);
});

test('media migration helpers preserve bytea/content safety, dedupe keys, and rollback manifest', () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const b64 = pngBytes.toString('base64');
  const dataUrl = `data:image/png;base64,${b64}`;
  const parsed = parseDataUrlImage(dataUrl);
  assert.equal(parsed.declaredMime, 'image/png');
  assert.deepEqual(parsed.body, pngBytes);
  assert.equal(parseDataUrlImage('data:text/html;base64,AAAA'), null);
  assert.equal(parseDataUrlImage(null), null);
  assert.equal(isIdenticalDataUrl(dataUrl, dataUrl), true);
  assert.equal(isIdenticalDataUrl(dataUrl, `data:image/jpeg;base64,${b64}`), false);
  assert.equal(isIdenticalDataUrl('', ''), false);

  assert.equal(isUuidLike(CHURCH_ID), true);
  assert.equal(isUuidLike('../../etc/passwd'), false);
  assert.equal(
    buildMigrationObjectKey({ churchId: CHURCH_ID, category: 'avatars', objectId: OTHER_ID, ext: '.JPG' }),
    `uploads/${CHURCH_ID}/avatars/${OTHER_ID}.jpg`,
  );
  assert.throws(
    () => buildMigrationObjectKey({ churchId: CHURCH_ID, category: 'avatars', objectId: '../x', ext: 'png' }),
    /Invalid row id/,
  );

  assert.equal(
    parseLinkedAvatarR2Ref(`r2:uploads/${CHURCH_ID}/avatars/${OTHER_ID}.webp`, CHURCH_ID),
    `uploads/${CHURCH_ID}/avatars/${OTHER_ID}.webp`,
  );
  assert.equal(parseLinkedAvatarR2Ref(`r2:uploads/${OTHER_ID}/avatars/${OTHER_ID}.webp`, CHURCH_ID), null);
  assert.equal(parseLinkedAvatarR2Ref(`r2:uploads/${CHURCH_ID}/avatars/../../secret.png`, CHURCH_ID), null);
  assert.equal(parseLinkedAvatarR2Ref(null, CHURCH_ID), null);

  const sha = createHash('sha256').update(pngBytes).digest('hex');
  assert.equal(
    headMatchesExpected({
      head: {
        ContentLength: pngBytes.length,
        Metadata: { sha256: sha, 'church-id': CHURCH_ID },
      },
      expectedSize: pngBytes.length,
      expectedSha256: sha,
      churchId: CHURCH_ID,
    }),
    true,
  );
  assert.equal(
    headMatchesExpected({
      head: {
        ContentLength: pngBytes.length + 1,
        Metadata: { sha256: sha, 'church-id': CHURCH_ID },
      },
      expectedSize: pngBytes.length,
      expectedSha256: sha,
      churchId: CHURCH_ID,
    }),
    false,
  );
  assert.equal(
    headMatchesExpected({
      head: { ContentLength: pngBytes.length, Metadata: { sha256: sha, 'church-id': OTHER_ID } },
      expectedSize: pngBytes.length,
      expectedSha256: sha,
      churchId: CHURCH_ID,
    }),
    false,
  );

  const manifest = createInitialManifest({
    mode: 'apply',
    churchId: CHURCH_ID,
    backupReference: 'br-backup-1',
    tableArg: null,
    limit: 10,
  });
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.mode, 'apply');
  assert.equal(manifest.churchId, CHURCH_ID);
  assert.equal(manifest.backupReference, 'br-backup-1');
  assert.equal(manifest.complete, false);
  assert.deepEqual(manifest.migrated, []);
  assert.equal(manifest.rollback.backupReference, 'br-backup-1');
  assert.equal(manifest.rollback.libraryContentPreserved, true);
  assert.match(manifest.rollback.note, /bytea is preserved/);

  const source = read('scripts/migrate-media-to-r2.mjs');
  assert.match(source, /requestChecksumCalculation: 'WHEN_REQUIRED'/);
  assert.match(source, /responseChecksumValidation: 'WHEN_REQUIRED'/);
  assert.match(source, /isSamePostgresDatabase/);
  assert.match(source, /tenant_identity/);
  assert.match(source, /writeManifest\(manifestPath, summary\)/);
  assert.match(source, /const isMain =/);
  assert.match(source, /import\.meta\.url/);
  assert.doesNotMatch(source, /DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE|DELETE\s+FROM/i);
});
