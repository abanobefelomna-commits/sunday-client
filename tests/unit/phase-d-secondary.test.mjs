import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  DEFAULT_CLASSES,
  PREPARATORY_CLASSES,
  SECONDARY_CLASSES,
  SECONDARY_GRADE_ORDER,
  SERVICE_DEFAULT_CLASSES,
  isFinalServiceGrade,
  nextDefaultGrade,
} from '../../src/server/class-defaults.ts';
import {
  PRIMARY_SERVICE_GRADES,
  partitionServiceClasses,
  resolveServiceSelection,
} from '../../src/server/service-places.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('D1: migration 024 adds secondary grades and the inactive service row', () => {
  const sql = read('db/tenant/024_secondary_service.sql');

  for (const grade of ['secondary_first', 'secondary_second', 'secondary_third']) {
    assert.match(sql, new RegExp(`ADD VALUE IF NOT EXISTS '${grade}'`));
  }
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM pg_type WHERE typname = 'classes_grade_enum'\)/);
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM pg_type WHERE typname = 'users_grades_enum'\)/);

  assert.match(sql, /INSERT INTO "services"/);
  assert.match(sql, /'secondary', 'Secondary', false, 3/);
  assert.match(sql, /ON CONFLICT \("key"\) DO NOTHING/);
  assert.match(sql, /IF to_regclass\('public\.services'\) IS NOT NULL/);

  assert.match(sql, /INSERT INTO "tenant_migrations" \("name"\) VALUES \('024_secondary_service'\)/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE)\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(sql, /UPDATE\s+"classes"/i);
});

test('D2: secondary defaults and promotion chain are the three secondary grades', () => {
  assert.deepEqual(
    SECONDARY_CLASSES.map((item) => item.grade),
    ['secondary_first', 'secondary_second', 'secondary_third'],
  );
  assert.deepEqual(SECONDARY_GRADE_ORDER, ['secondary_first', 'secondary_second', 'secondary_third']);
  assert.deepEqual(SERVICE_DEFAULT_CLASSES.secondary, SECONDARY_CLASSES);
  assert.equal(new Set(SECONDARY_CLASSES.map((item) => item.sortOrder)).size, 3);
  assert.equal(
    new Set(SECONDARY_CLASSES.map((item) => item.name)).size,
    3,
  );

  // The two existing services are untouched.
  assert.deepEqual(SERVICE_DEFAULT_CLASSES.sunday_school, DEFAULT_CLASSES);
  assert.deepEqual(SERVICE_DEFAULT_CLASSES.preparatory, PREPARATORY_CLASSES);

  assert.equal(nextDefaultGrade('secondary_first'), 'secondary_second');
  assert.equal(nextDefaultGrade('secondary_second'), 'secondary_third');
  assert.equal(nextDefaultGrade(' SECONDARY_SECOND '), 'secondary_third');
  assert.equal(nextDefaultGrade('secondary_third'), null);

  // Preparatory still ends the service on its own; the transfer to secondary
  // is an explicit promotion choice, not an automatic grade mapping.
  assert.equal(nextDefaultGrade('prep_second'), 'prep_third');
  assert.equal(nextDefaultGrade('prep_third'), null);
  assert.equal(nextDefaultGrade('general'), null);
});

test('D3: activation can toggle and seed the secondary service', () => {
  const route = read('app/api/super-admin/churches/[churchId]/services/route.ts');
  const classes = read('src/server/classes.ts');

  assert.match(route, /TOGGLEABLE_SERVICES = new Set<ServiceKey>\(\['preparatory', 'secondary'\]\)/);
  assert.match(route, /ensureServiceDefaultClasses\(key\)/);
  assert.match(classes, /SERVICE_DEFAULT_CLASSES\[serviceKey\]/);
});

test('D4: the Super Admin dashboard activates both prepared services', () => {
  const dashboard = read('app/super-admin/dashboard/page.tsx');

  assert.match(dashboard, /handleActivateChurchService\(\s*church: ChurchItem,\s*serviceKey: "preparatory" \| "secondary",?\s*\)/);
  assert.match(dashboard, /handleActivateChurchService\(church, "preparatory"\)/);
  assert.match(dashboard, /handleActivateChurchService\(church, "secondary"\)/);
  assert.match(dashboard, /تفعيل خدمة الثانوي/);
  assert.match(dashboard, /<option value="secondary"/);
  assert.match(dashboard, /"sunday_school" \| "preparatory" \| "secondary"/);
});

test('D5: registration and the public directory handle a third service generically', () => {
  const i18n = read('app/lib/app-i18n.ts');
  const page = read('app/components/auth/RegistrationExperience.tsx');
  const publicClasses = read('app/api/public/church-classes/route.ts');

  assert.match(i18n, /"register\.serviceSecondary": "ثانوي"/);
  assert.match(i18n, /"register\.serviceSecondary": "Secondary"/);
  assert.match(i18n, /"register\.serviceSecondaryHint"/);

  assert.match(page, /const serviceLabel = \(key: string\) =>/);
  assert.match(page, /key === "secondary"/);
  assert.match(page, /serviceLabel\(service\.key\)/);
  assert.match(page, /serviceHint\(service\.key\)/);

  const header = read('app/components/AppHeader.tsx');
  assert.match(header, /const serviceLabel = \(service: \{ key: string; name: string \}\)/);
  assert.match(header, /t\("register\.serviceSecondary"\)/);
  assert.match(header, /serviceLabel\(service\)/);

  // The directory lists whatever services the tenant has active; it never
  // hardcodes the service keys.
  assert.match(publicClasses, /listActiveServices\(\)/);
  assert.doesNotMatch(publicClasses, /'preparatory'|"preparatory"/);
});

test('D6: promotion from preparatory 3 prefers secondary 1 when it exists', () => {
  const page = read('app/promotion/page.tsx');

  assert.match(page, /const secondaryFirst = classes\.find\(\(item\) => item\.grade === "secondary_first"\)/);
  assert.match(page, /return secondaryFirst\?\.id \?\? FINISHED_DESTINATION/);
  assert.match(page, /الفصل الثانوي المناسب لنقله/);
});

test('D7: the bundled tenant schema includes migration 024', () => {
  const bundle = read('src/server/tenant/schema.generated.ts');
  assert.match(bundle, /"name": "024_secondary_service\.sql"/);
  assert.match(bundle, /'secondary', 'Secondary', false, 3/);
});

test('D8: preparatory and secondary grades are assignable service places', () => {
  const secondaryFirstId = '33333333-3333-4333-8333-333333333333';
  const prepFirstId = '44444444-4444-4444-8444-444444444444';
  const generalId = '99999999-9999-4999-8999-999999999999';

  for (const grade of [
    'prep_first',
    'prep_second',
    'prep_third',
    'secondary_first',
    'secondary_second',
    'secondary_third',
  ]) {
    assert.ok(PRIMARY_SERVICE_GRADES.includes(grade), `${grade} must be a primary grade`);
  }

  const classes = [
    { id: prepFirstId, name: 'Preparatory 1', grade: 'prep_first', isActive: true },
    { id: secondaryFirstId, name: 'Secondary 1', grade: 'secondary_first', isActive: true },
    { id: generalId, name: 'General', grade: 'general', isActive: true },
  ];
  const { primary, general } = partitionServiceClasses(classes);
  assert.equal(primary.length, 2);
  assert.equal(general?.id, generalId);

  const accepted = resolveServiceSelection({
    classes,
    requestedClassIds: [prepFirstId, secondaryFirstId],
    generalService: false,
    roleCode: 'servant',
  });
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted, {
    ok: true,
    classIds: [prepFirstId, secondaryFirstId],
    generalService: false,
    generalClassId: generalId,
  });

  const leader = resolveServiceSelection({
    classes,
    requestedClassIds: [secondaryFirstId],
    generalService: false,
    roleCode: 'class_leader',
  });
  assert.equal(leader.ok, true);

  const i18n = read('app/lib/app-i18n.ts');
  for (const key of [
    'prep_first',
    'prep_second',
    'prep_third',
    'secondary_first',
    'secondary_second',
    'secondary_third',
  ]) {
    assert.match(i18n, new RegExp(`"grade\\.${key}":`), `${key} needs Arabic and English labels`);
  }
});

test('D9: secondary 3 can finish the service like preparatory 3', () => {
  assert.equal(isFinalServiceGrade('prep_third'), true);
  assert.equal(isFinalServiceGrade('PREP_THIRD'), true);
  assert.equal(isFinalServiceGrade('secondary_third'), true);
  assert.equal(isFinalServiceGrade(' SECONDARY_THIRD '), true);
  assert.equal(isFinalServiceGrade('secondary_second'), false);
  assert.equal(isFinalServiceGrade('general'), false);
  assert.equal(isFinalServiceGrade(null), false);
  assert.equal(isFinalServiceGrade(undefined), false);

  const route = read('app/api/promotion/route.ts');
  const page = read('app/promotion/page.tsx');

  assert.match(route, /isFinalServiceGrade/);
  assert.match(page, /const canFinishService = isFinalServiceGrade\(fromClass\?\.grade\)/);
  assert.match(page, /if \(isFinalServiceGrade\(fromClass\?\.grade\)\) return FINISHED_DESTINATION;/);
  assert.match(page, /fromClass\?\.grade === "secondary_third"/);
  assert.match(page, /الصف الثالث الثانوي هو نهاية خدمة الثانوي/);

  // The operator can still choose any class; only the finished option and the
  // suggested destination depend on the final grade.
  assert.match(page, /\.filter\(\(item\) => item\.id !== fromClassId\)/);
});

test('D10: the tenant migration runner supports migration 024', () => {
  const runner = read('scripts/migrate-tenant.mjs');

  assert.match(runner, /'024_secondary_service'/);
  assert.match(runner, /name === '024_secondary_service'/);
  assert.match(runner, /secondary grades and the service row are present/);
  assert.match(runner, /to_regclass\('public\.services'\)/);
  assert.match(runner, /018-024/);
});
