import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  canAccessService,
  canManageClassPriestsForClass,
  canManageClassStructureForClass,
  canManageServantRecord,
  canManageServantsInClass,
  canReadClass,
  canWriteClass,
  hasBroadClassRead,
  isChurchWideAttendanceManager,
  isClassInServiceScope,
  isServiceAdmin,
  isServiceScopedAccess,
  readScopeClassIds,
  servantAttendanceClassScope,
} from '../../src/server/access.ts';
import {
  readRequestedServiceKey,
  resolveRequestedServiceId,
} from '../../src/server/services.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const PREP_SERVICE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SUNDAY_SERVICE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PREP_CLASS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUNDAY_CLASS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const multiServiceKeys = {
  [PREP_SERVICE]: 'preparatory',
  [SUNDAY_SERVICE]: 'sunday_school',
};

function baseAccess(overrides = {}) {
  return {
    privileged: false,
    classIds: [],
    ledClassIds: [],
    userId: 'user-1',
    role: 'servant',
    servantId: 'servant-1',
    servantRole: 'خادم',
    ...overrides,
  };
}

test('B1: schema probe and cached fallback stay legacy-safe', () => {
  const services = read('src/server/services.ts');

  assert.match(services, /SCHEMA_CACHE_TTL_MS = 60_000/);
  assert.match(services, /to_regclass\('public\.services'\) IS NOT NULL/);
  assert.match(services, /table_name = 'classes'[\s\S]*column_name = 'serviceId'/);
  assert.match(services, /if \(!key\) return false/);
  assert.match(services, /catch \{[\s\S]*return false;[\s\S]*\}/);
  assert.match(services, /serviceScoped: activeServices\.length > 1/);
  assert.match(services, /m\."status" = 'active'/);
});

test('B4: legacy and single-service churches keep exact broad access', () => {
  const legacyAdmin = baseAccess({ privileged: true, role: 'admin', servantRole: 'مسؤول' });
  assert.equal(isServiceScopedAccess(legacyAdmin), false);
  assert.equal(canReadClass(legacyAdmin, SUNDAY_CLASS), true);
  assert.equal(canReadClass(legacyAdmin, null), true);
  assert.equal(canWriteClass(legacyAdmin, PREP_CLASS), true);
  assert.equal(hasBroadClassRead(legacyAdmin), true);
  assert.equal(readScopeClassIds(legacyAdmin), null);
  assert.equal(isChurchWideAttendanceManager(legacyAdmin), true);
  assert.equal(servantAttendanceClassScope(legacyAdmin), null);

  assert.deepEqual(
    resolveRequestedServiceId({ serviceScoped: false, serviceIds: [] }, 'preparatory'),
    { ok: true, serviceId: null },
  );
});

test('B4: a service-scoped administrator is limited to administered services', () => {
  const prepAdmin = baseAccess({
    privileged: true,
    role: 'admin',
    servantRole: 'مسؤول',
    serviceScoped: true,
    serviceIds: [PREP_SERVICE],
    adminServiceIds: [PREP_SERVICE],
    allServices: false,
    classIds: [PREP_CLASS],
    serviceKeyById: multiServiceKeys,
  });

  assert.equal(isServiceScopedAccess(prepAdmin), true);
  assert.equal(canReadClass(prepAdmin, PREP_CLASS), true);
  assert.equal(canReadClass(prepAdmin, SUNDAY_CLASS), false);
  assert.equal(canReadClass(prepAdmin, null), false);
  assert.equal(canWriteClass(prepAdmin, PREP_CLASS), true);
  assert.equal(canWriteClass(prepAdmin, SUNDAY_CLASS), false);
  assert.equal(hasBroadClassRead(prepAdmin), false);
  assert.deepEqual(readScopeClassIds(prepAdmin), [PREP_CLASS]);

  assert.equal(isServiceAdmin(prepAdmin, PREP_SERVICE), true);
  assert.equal(isServiceAdmin(prepAdmin, SUNDAY_SERVICE), false);
  assert.equal(canAccessService(prepAdmin, PREP_SERVICE), true);
  assert.equal(canAccessService(prepAdmin, SUNDAY_SERVICE), false);

  assert.equal(isChurchWideAttendanceManager(prepAdmin), false);
  assert.deepEqual(servantAttendanceClassScope(prepAdmin), [PREP_CLASS]);
  assert.equal(canManageServantsInClass(prepAdmin, PREP_CLASS), true);
  assert.equal(canManageServantsInClass(prepAdmin, SUNDAY_CLASS), false);
  assert.equal(isClassInServiceScope(prepAdmin, PREP_CLASS), true);
  assert.equal(isClassInServiceScope(prepAdmin, SUNDAY_CLASS), false);
  assert.equal(canManageClassStructureForClass(prepAdmin, PREP_CLASS), true);
  assert.equal(canManageClassStructureForClass(prepAdmin, SUNDAY_CLASS), false);
  assert.equal(canManageClassPriestsForClass(prepAdmin, PREP_CLASS), true);
  assert.equal(canManageClassPriestsForClass(prepAdmin, SUNDAY_CLASS), false);

  assert.equal(
    canManageServantRecord(prepAdmin, { id: 'servant-2', role: 'خادم', classIds: [SUNDAY_CLASS] }),
    false,
  );
  assert.equal(
    canManageServantRecord(prepAdmin, { id: 'servant-3', role: 'خادم', classIds: [PREP_CLASS] }),
    true,
  );
});

test('B4: a multi-service administrator never receives an unrestricted read scope', () => {
  const scopedAdmin = baseAccess({
    privileged: true,
    role: 'admin',
    servantRole: 'مسؤول',
    serviceScoped: true,
    serviceIds: [PREP_SERVICE],
    adminServiceIds: [PREP_SERVICE],
    allServices: false,
    classIds: [PREP_CLASS],
  });

  const scope = readScopeClassIds(scopedAdmin);
  assert.notEqual(scope, null);
  assert.deepEqual(scope, [PREP_CLASS]);
});

test('B4: priests keep church-wide service visibility without memberships', () => {
  const priest = baseAccess({
    privileged: true,
    role: 'priest',
    servantRole: 'أب كاهن',
    serviceScoped: true,
    serviceIds: [PREP_SERVICE, SUNDAY_SERVICE],
    adminServiceIds: [PREP_SERVICE, SUNDAY_SERVICE],
    allServices: true,
    classIds: [],
    serviceKeyById: multiServiceKeys,
  });

  assert.equal(isServiceScopedAccess(priest), false);
  assert.equal(canReadClass(priest, PREP_CLASS), true);
  assert.equal(canReadClass(priest, SUNDAY_CLASS), true);
  assert.equal(readScopeClassIds(priest), null);
  assert.equal(isServiceAdmin(priest, SUNDAY_SERVICE), true);
  assert.equal(isChurchWideAttendanceManager(priest), true);
});

test('B5: a pending servant sees no data in a multi-service church', () => {
  const pending = baseAccess({
    serviceScoped: true,
    serviceIds: [],
    adminServiceIds: [],
    allServices: false,
    classIds: [],
  });

  assert.equal(isServiceScopedAccess(pending), true);
  assert.equal(canReadClass(pending, PREP_CLASS), false);
  assert.equal(canWriteClass(pending, PREP_CLASS), false);
  assert.deepEqual(readScopeClassIds(pending), []);
  assert.equal(canAccessService(pending, PREP_SERVICE), false);
});

test('B5: a client service choice without membership is rejected with 403 semantics', () => {
  const sundayAdmin = {
    serviceScoped: true,
    allServices: false,
    serviceIds: [SUNDAY_SERVICE],
    serviceKeyById: multiServiceKeys,
  };

  assert.deepEqual(resolveRequestedServiceId(sundayAdmin, 'preparatory'), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
  assert.deepEqual(resolveRequestedServiceId(sundayAdmin, 'sunday_school'), {
    ok: true,
    serviceId: SUNDAY_SERVICE,
  });
  assert.deepEqual(resolveRequestedServiceId(sundayAdmin, 'secondary'), {
    ok: false,
    code: 'SERVICE_UNKNOWN',
  });
  assert.deepEqual(resolveRequestedServiceId(sundayAdmin, null), { ok: true, serviceId: null });
});

test('B5: service selector reads query string and header without trusting input', () => {
  const queryRequest = new Request('http://localhost/api/children?service=PREPARATORY');
  assert.equal(readRequestedServiceKey(queryRequest), 'preparatory');

  const headerRequest = new Request('http://localhost/api/children', {
    headers: { 'x-service-key': ' Sunday_School ' },
  });
  assert.equal(readRequestedServiceKey(headerRequest), 'sunday_school');

  assert.equal(readRequestedServiceKey(new Request('http://localhost/api/children')), null);
});

test('B5: content routes reject a spoofed service and guard class scope', () => {
  const guardedRoutes = [
    'app/api/children/route.ts',
    'app/api/children/[id]/route.ts',
    'app/api/attendance/route.ts',
    'app/api/attendance/report/route.ts',
    'app/api/attendance/sessions/route.ts',
    'app/api/attendance/summary/route.ts',
    'app/api/attendance/bulk/route.ts',
    'app/api/attendance/sync/route.ts',
    'app/api/class-problems/route.ts',
    'app/api/visitations/route.ts',
    'app/api/promotion/route.ts',
    'app/api/analytics/overview/route.ts',
    'app/api/follow-ups/route.ts',
    'app/api/servants/route.ts',
    'app/api/servants/[id]/route.ts',
  ];

  for (const path of guardedRoutes) {
    const source = read(path);
    assert.match(source, /forbiddenServiceSelection\(req, access\)/, `${path} must verify service selection`);
  }

  assert.match(
    read('app/api/children/route.ts'),
    /if \(!canWriteClass\(access, classId\)\) return forbidden\(\)/,
  );
  assert.match(
    read('app/api/children/[id]/route.ts'),
    /if \(!canWriteClass\(access, targetClassId\)\) return forbidden\(\)/,
  );
  assert.match(
    read('app/api/classes/[id]/route.ts'),
    /canManageClassStructureForClass\(access, id\)/,
  );
  assert.match(
    read('app/api/classes/[id]/priests/route.ts'),
    /canManageClassPriestsForClass\(access, id\)/,
  );
  assert.match(read('app/api/servants/[id]/route.ts'), /servantBelongsToServices\(id/);
});

test('B5: children, attendance and class-problem queries always carry class scope', () => {
  const childrenRoute = read('app/api/children/route.ts');
  assert.match(childrenRoute, /c\."classId" = ANY\(\$7::uuid\[\]\)/);
  assert.match(childrenRoute, /readScopeClassIds\(access\)/);

  const attendanceRoute = read('app/api/attendance/route.ts');
  assert.match(attendanceRoute, /readScopeClassIds\(access\)/);
  assert.match(attendanceRoute, /classId" = ANY\(\$7::uuid\[\]\)/);

  const classProblems = read('src/server/class-problems.ts');
  assert.match(classProblems, /readScopeClassIds\(access\)/);
  assert.match(classProblems, /WHERE_FILTERS/);
  assert.match(classProblems, /p\."classId"/);
});

test('B2/B3: new migrations are additive, idempotent and never destructive', () => {
  const tenantMigration = read('db/tenant/023_services_foundation.sql');
  const platformMigration = read('db/platform/016_church_codes_service_key.sql');
  const bundle = read('src/server/tenant/schema.generated.ts');

  for (const migration of [tenantMigration, platformMigration]) {
    assert.doesNotMatch(
      migration,
      /\b(DROP\s+(TABLE|COLUMN|CONSTRAINT|INDEX)|TRUNCATE|DELETE\s+FROM)\b/i,
    );
  }

  assert.match(tenantMigration, /CREATE TABLE IF NOT EXISTS "services"/);
  assert.match(tenantMigration, /CREATE TABLE IF NOT EXISTS "user_service_memberships"/);
  assert.match(tenantMigration, /ADD COLUMN IF NOT EXISTS "serviceId"/);
  assert.match(tenantMigration, /'preparatory'/);
  assert.match(tenantMigration, /'secondary'/);
  assert.match(tenantMigration, /CREATE INDEX IF NOT EXISTS/);
  assert.match(tenantMigration, /INSERT INTO "tenant_migrations" \("name"\) VALUES \('023_services_foundation'\)/);
  assert.match(tenantMigration, /ON CONFLICT \("name"\) DO NOTHING/);

  assert.match(platformMigration, /ADD COLUMN IF NOT EXISTS "serviceKey"/);
  assert.match(platformMigration, /CREATE INDEX IF NOT EXISTS/);
  assert.match(
    platformMigration,
    /INSERT INTO "platform_migrations" \("name"\)\s+VALUES \('016_church_codes_service_key'\)/,
  );

  assert.match(bundle, /023_services_foundation/);
  assert.match(bundle, /CREATE TABLE IF NOT EXISTS \\"services\\"/);
});

test('B4: dashboard has no service activation and keeps admin service binding', () => {
  const page = read('app/super-admin/dashboard/page.tsx');

  assert.doesNotMatch(page, /تفعيل خدمة/);
  assert.doesNotMatch(page, /churches\/\$\{church\.id\}\/services/);
  assert.match(page, /adminServiceSelections/);
  assert.match(page, /serviceKey: adminServiceSelection\(church\)/);
  assert.match(page, /migration016Applied/);
});
