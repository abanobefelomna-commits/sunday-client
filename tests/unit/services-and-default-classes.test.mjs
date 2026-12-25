import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  DEFAULT_CLASSES,
  PREPARATORY_CLASSES,
  SECONDARY_CLASSES,
  SERVICE_DEFAULT_CLASSES,
} from '../../src/server/class-defaults.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('three services each have their default classes, with the requested Arabic names', () => {
  assert.deepEqual(Object.keys(SERVICE_DEFAULT_CLASSES), ['sunday_school', 'preparatory', 'secondary']);
  assert.deepEqual(
    PREPARATORY_CLASSES.map((item) => [item.grade, item.name]),
    [
      ['prep_first', 'أولى إعدادي'],
      ['prep_second', 'ثانية إعدادي'],
      ['prep_third', 'ثالثة إعدادي'],
    ],
  );
  assert.deepEqual(
    SECONDARY_CLASSES.map((item) => [item.grade, item.name]),
    [
      ['secondary_first', 'أولى ثانوي'],
      ['secondary_second', 'ثانية ثانوي'],
      ['secondary_third', 'ثالثة ثانوي'],
    ],
  );
  // The Sunday-school defaults are untouched.
  assert.equal(DEFAULT_CLASSES.length, 8);
  assert.deepEqual(DEFAULT_CLASSES.map((item) => item.name).slice(0, 2), ['حضانة', 'أولى ابتدائي']);

  // A class name is unique per church (UQ_classes_tenant_name_key), so the six
  // new names must not collide with each other or with the Sunday defaults.
  const names = [...DEFAULT_CLASSES, ...PREPARATORY_CLASSES, ...SECONDARY_CLASSES].map((item) =>
    item.name.trim().toLowerCase(),
  );
  assert.equal(new Set(names).size, names.length);
});

test('tenant migrations contain no corrupted Arabic (mojibake) text', () => {
  const dir = resolve(process.cwd(), 'db/tenant');
  const mojibake = /[ØÙÃÂ][\u0080-\u00BF]|\uFFFD|\?{4,}/;
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.sql'))) {
    const sql = readFileSync(resolve(dir, name), 'utf8');
    assert.doesNotMatch(sql, mojibake, `${name} contains garbled text`);
  }
  assert.doesNotMatch(read('src/server/class-defaults.ts'), mojibake);
});

test('migrations 023 -> 024 -> 026 are ordered and 026 depends on 023 only', () => {
  const files = readdirSync(resolve(process.cwd(), 'db/tenant')).filter((f) => f.endsWith('.sql')).sort();
  const index = (prefix) => files.findIndex((file) => file.startsWith(prefix));
  assert.ok(index('023_') >= 0 && index('023_') < index('024_'));
  assert.ok(index('024_') < index('026_'));

  const sql = read('db/tenant/026_services_always_active.sql');
  assert.match(sql, /requires migration 023/);
  // Roles come from ASCII codes, never from Arabic text comparison.
  assert.match(sql, /r\."code" = 'ADMIN'/);
  assert.match(sql, /r\."code" = 'CLASS_LEADER'/);
  assert.doesNotMatch(sql, /[\u0600-\u06FF]/);
});

test('class seeding is idempotent, keyed by church + service + grade, and never destructive', () => {
  const classes = read('src/server/classes.ts');
  const provisioning = read('src/server/platform/provisioning.ts');

  for (const [label, source, serviceRef] of [
    ['classes.ts', classes, '$2'],
    ['provisioning.ts', provisioning, 's."id"'],
  ]) {
    assert.match(source, /WHERE NOT EXISTS \(/, `${label} must skip existing classes`);
    assert.ok(
      source.includes(`existing."serviceId" = ${serviceRef}`),
      `${label} must key the check by service`,
    );
    assert.match(source, /existing\."grade"::text = defaults\.grade/);
    assert.match(source, /ON CONFLICT DO NOTHING/);
  }

  // A soft-deleted default class is not brought back by a re-run.
  const seedFn = classes.slice(classes.indexOf('export async function ensureServiceDefaultClasses'));
  assert.doesNotMatch(seedFn.slice(0, seedFn.indexOf('export async function restoreDefaultClasses')), /deletedAt" IS NULL\n\s+AND existing/);

  const seedProvision = provisioning.slice(
    provisioning.indexOf('async function seedTenantServices'),
    provisioning.indexOf('export interface ServiceProvisioningFacts'),
  );
  // Only classes with no service are attached to Sunday school; nothing else is
  // renamed, moved or removed, and no people or leaders are created.
  assert.match(seedProvision, /WHERE "churchId" = \$1 AND "serviceId" IS NULL/);
  assert.doesNotMatch(seedProvision, /\bDELETE\b|\bTRUNCATE\b|\bDROP\b/i);
  assert.doesNotMatch(seedProvision, /UPDATE "(children|servants|class_leaders|servants_classes|users)"/);
  assert.doesNotMatch(seedProvision, /leadServantId|class_leaders/);
  assert.doesNotMatch(classes.slice(0, classes.indexOf('export async function restoreDefaultClasses')), /leadServantId = /);
});

test('provisioning seeds all services and verifies them before the church is activated', () => {
  const provisioning = read('src/server/platform/provisioning.ts');

  assert.match(provisioning, /await seedTenantServices\(sql, input\.churchId\)/);
  assert.match(provisioning, /Object\.keys\(SERVICE_DEFAULT_CLASSES\)/);
  assert.match(provisioning, /export async function verifyTenantServices/);
  assert.match(provisioning, /SERVICES_VERIFICATION_FAILED/);

  const verifyIdx = provisioning.indexOf("setJobStep(job.id, 'verify_services')");
  const activateIdx = provisioning.indexOf("SET \"status\" = 'active'");
  const migrateIdx = provisioning.indexOf("setJobStep(job.id, 'apply_migrations')");
  assert.ok(migrateIdx > 0 && migrateIdx < verifyIdx, 'verification must follow the migrations');
  assert.ok(verifyIdx < activateIdx, 'verification must precede activation');
  assert.match(provisioning, /"servicesWithoutClasses"/);
  assert.match(provisioning, /"classesWithoutService"/);
});

test('the bundle that provisions new churches contains 023, 024 and 026', () => {
  const bundle = read('src/server/tenant/schema.generated.ts');
  for (const name of ['023_services_foundation', '024_secondary_service', '026_services_always_active']) {
    assert.match(bundle, new RegExp(`"name": "${name}\\.sql"`));
  }
});

test('classes can still be added by hand in any service', () => {
  const route = read('app/api/classes/route.ts');
  // Manual classes use a unique custom grade, so they never collide with defaults.
  assert.match(route, /'custom-' \|\| replace\(uuid_generate_v4\(\)::text/);
  assert.match(route, /"serviceId"/);
  // `services` has no churchId column (one tenant database per church).
  assert.doesNotMatch(route, /FROM "services" WHERE[^`]*"churchId"/);
});

test('no Activate/Deactivate service controls were added', () => {
  const route = read('app/api/super-admin/churches/[churchId]/services/route.ts');
  assert.match(route, /SERVICE_ACTIVATION_RETIRED/);
  assert.doesNotMatch(read('db/tenant/026_services_always_active.sql'), /SET "isActive" = false/);
});
