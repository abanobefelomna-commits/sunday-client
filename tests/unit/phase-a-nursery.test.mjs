import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { DEFAULT_CLASSES, nextDefaultGrade } from '../../src/server/class-defaults.ts';
import { PRIMARY_SERVICE_GRADES } from '../../src/server/service-places.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const migration021 = read('db/tenant/021_nursery_class.sql');
const migrateRunner = read('scripts/migrate-tenant.mjs');
const schemaBundle = read('src/server/tenant/schema.generated.ts');
const i18n = read('app/lib/app-i18n.ts');

test('nursery is the first default grade and every later grade shifts once', () => {
  assert.equal(DEFAULT_CLASSES[0].grade, 'nursery');
  assert.equal(DEFAULT_CLASSES[0].sortOrder, 1);
  assert.deepEqual(
    DEFAULT_CLASSES.map(({ sortOrder }) => sortOrder),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.ok(PRIMARY_SERVICE_GRADES.includes('nursery'));
});

test('promotion suggests nursery → first and stops at general', () => {
  assert.equal(nextDefaultGrade('nursery'), 'first');
  assert.equal(nextDefaultGrade('first'), 'second');
  assert.equal(nextDefaultGrade('fifth'), 'sixth');
  assert.equal(nextDefaultGrade('sixth'), 'general');
  assert.equal(nextDefaultGrade('general'), null);
  assert.equal(nextDefaultGrade('custom'), null);
  assert.equal(nextDefaultGrade(null), null);
});

test('nursery migration is additive, idempotent, and records itself', () => {
  assert.match(migration021, /ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'nursery'/);
  assert.match(migration021, /ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'nursery'/);
  assert.match(migration021, /WHERE NOT EXISTS[\s\S]*"grade"::text = 'nursery'/);
  assert.match(migration021, /ON CONFLICT DO NOTHING/);
  assert.match(migration021, /INSERT INTO "tenant_migrations" \("name"\) VALUES \('021_nursery_class'\)/);
  assert.match(migration021, /'nursery', 'عام', true, 1/);
  assert.doesNotMatch(migration021, /\b(DROP|TRUNCATE)\b/i);
  assert.doesNotMatch(migration021, /\bDELETE\s+FROM\b/i);
});

test('migration runner commits enum additions outside the transactional batch', () => {
  assert.match(migrateRunner, /'021_nursery_class'/);
  assert.match(migrateRunner, /ALTER\\s\+TYPE/);
  assert.match(migrateRunner, /for \(const statement of enumStatements\)/);
  assert.ok(
    migrateRunner.indexOf('for (const statement of enumStatements)') <
      migrateRunner.indexOf('sql.transaction(transactional'),
  );
});

test('the generated schema bundle ships the nursery migration', () => {
  assert.match(schemaBundle, /"name": "021_nursery_class\.sql"/);
  assert.match(schemaBundle, /ADD VALUE IF NOT EXISTS 'nursery'/);
});

test('the runtime default seeder shifts legacy classes only while nursery is absent', () => {
  const classesSource = read('src/server/classes.ts');
  assert.match(classesSource, /missing_nursery/);
  assert.match(classesSource, /"sortOrder" = c\."sortOrder" \+ 1/);
  assert.match(classesSource, /existing\."grade"::text = 'nursery'/);
});

test('Arabic and English translations include the nursery grade', () => {
  assert.match(i18n, /"grade\.nursery": "حضانة"/);
  assert.match(i18n, /"grade\.nursery": "Nursery"/);
});
