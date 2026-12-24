import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  canOpenClassDetails,
  canReadClass,
  canViewClassSummary,
  classSummaryServiceIds,
} from '../../src/server/access.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Synthetic fixtures only: no real names, children or church data.
const SUNDAY = 'svc-sunday';
const PREP = 'svc-prep';
const CLASS_A = 'class-a'; // sunday, led by the leader below
const CLASS_B = 'class-b'; // sunday, someone else's
const CLASS_P = 'class-p'; // preparatory

const base = {
  userId: 'u1',
  role: 'servant',
  servantId: 's1',
  servantRole: 'خادم',
  privileged: false,
  serviceScoped: true,
  allServices: false,
  serviceIds: [SUNDAY],
  selectedServiceId: SUNDAY,
};

const leader = { ...base, servantRole: 'قائد فصل', classIds: [CLASS_A], ledClassIds: [CLASS_A] };
const servant = { ...base, classIds: [CLASS_A], ledClassIds: [] };
const sundayAdmin = {
  ...base,
  role: 'admin',
  privileged: true,
  adminServiceIds: [SUNDAY],
  classIds: [CLASS_A, CLASS_B],
  ledClassIds: [],
};
const priest = {
  ...base,
  role: 'priest',
  servantRole: 'أب كاهن',
  privileged: true,
  allServices: true,
  serviceIds: [],
  selectedServiceId: null,
  classIds: [],
};
const pending = { ...base, serviceIds: [], selectedServiceId: null, classIds: [], ledClassIds: [] };

test('summary: every active member of the service sees every class of that service', () => {
  for (const who of [leader, servant, sundayAdmin]) {
    assert.equal(canViewClassSummary(who, SUNDAY), true);
  }
});

test('details: a class leader opens only the led class', () => {
  assert.equal(canOpenClassDetails(leader, CLASS_A), true);
  assert.equal(canOpenClassDetails(leader, CLASS_B), false, 'same service, not assigned');
  assert.equal(canOpenClassDetails(leader, CLASS_P), false, 'other service');
  assert.equal(canOpenClassDetails(leader, 'unknown-id'), false, 'forged id');
  assert.equal(canOpenClassDetails(leader, null), false);
  assert.equal(canOpenClassDetails(leader, undefined), false);
});

test('summary and details are independent permissions', () => {
  assert.equal(canViewClassSummary(leader, SUNDAY), true);
  assert.equal(canOpenClassDetails(leader, CLASS_B), false);
  assert.equal(canReadClass(leader, CLASS_B), false);
});

test('service isolation: a Sunday-school member sees nothing of preparatory', () => {
  for (const who of [leader, servant, sundayAdmin]) {
    assert.equal(canViewClassSummary(who, PREP), false);
    assert.equal(canOpenClassDetails(who, CLASS_P), false);
  }
  assert.deepEqual(classSummaryServiceIds(leader), [SUNDAY]);
});

test('a client-selected service the account does not belong to never widens the scope', () => {
  const forged = { ...leader, selectedServiceId: PREP };
  assert.deepEqual(classSummaryServiceIds(forged), []);
  assert.equal(canViewClassSummary(forged, PREP), false);
});

test('pending or membership-less accounts see no summaries and open nothing', () => {
  assert.deepEqual(classSummaryServiceIds(pending), []);
  assert.equal(canViewClassSummary(pending, SUNDAY), false);
  assert.equal(canOpenClassDetails(pending, CLASS_A), false);
});

test('a service administrator stays inside the administered service', () => {
  assert.equal(canOpenClassDetails(sundayAdmin, CLASS_A), true);
  assert.equal(canOpenClassDetails(sundayAdmin, CLASS_B), true);
  assert.equal(canOpenClassDetails(sundayAdmin, CLASS_P), false);
});

test('a priest keeps church-wide scope, narrowed by an explicit service choice', () => {
  assert.equal(classSummaryServiceIds(priest), null);
  assert.equal(canViewClassSummary(priest, PREP), true);
  assert.deepEqual(classSummaryServiceIds({ ...priest, selectedServiceId: PREP }), [PREP]);
  assert.equal(canViewClassSummary({ ...priest, selectedServiceId: PREP }, SUNDAY), false);
});

test('legacy and single-service churches keep the church-wide summary list', () => {
  const legacy = { ...servant, serviceScoped: false, serviceIds: [], selectedServiceId: null };
  assert.equal(classSummaryServiceIds(legacy), null);
  assert.equal(canViewClassSummary(legacy, null), true);
  assert.equal(canOpenClassDetails(legacy, CLASS_B), false, 'details still need assignment');
});

test('routes: directory is server-scoped and never returns sensitive data', () => {
  // Comments may mention sensitive words; only executable code is checked.
  const route = read('app/api/classes/directory/route.ts')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.match(route, /classSummaryServiceIds\(access\)/);
  assert.match(route, /= ANY\(\$3::uuid\[\]\)/);
  assert.match(route, /canEnter: canOpenClassDetails\(access, row\.id\)/);
  assert.doesNotMatch(route, /childrenCount|servantsCount|"phone"|"email"|"children"|attendance/);
  assert.doesNotMatch(route, /searchParams\.get\('(serviceId|classId)'\)/);
});

test('routes: class detail, image write and library use detail-level authorization', () => {
  assert.match(read('app/api/classes/[id]/route.ts'), /canOpenClassDetails\(access, id\)/);
  const image = read('app/api/classes/[id]/image/route.ts');
  assert.match(image, /canViewClassSummary\(access, cls\.serviceId\)/);
  assert.equal((image.match(/authorizeClass\(user, id\)/g) ?? []).length, 2, 'PATCH and DELETE');
  const middleware = read('src/server/middleware.ts');
  assert.match(middleware, /access\.privileged && !isServiceScopedAccess\(access\)\) return true/);
});

test('routes: client supplied classId/serviceId are always re-checked on the server', () => {
  const guarded = [
    ['app/api/children/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/children/[id]/route.ts', /canReadClass\(access, row\.classId\)/],
    ['app/api/children/[id]/profile/route.ts', /canReadClass\(access, child\.classId\)/],
    ['app/api/attendance/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/attendance/bulk/route.ts', /canWriteClass\(access, classId\)/],
    ['app/api/attendance/report/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/attendance/summary/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/visitations/route.ts', /canReadClass\(access, child\.classId\)/],
    ['app/api/visitations/child/[childId]/route.ts', /canReadClass\(access, child\.classId\)/],
    ['app/api/follow-ups/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/class-problems/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/analytics/overview/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/classes/[id]/library/route.ts', /canReadClass\(access, id\)/],
    ['app/api/classes/[id]/priests/route.ts', /canReadClass\(access, id\)/],
  ];
  for (const [file, pattern] of guarded) {
    assert.match(read(file), pattern, `${file} must keep its class scope guard`);
  }
});
