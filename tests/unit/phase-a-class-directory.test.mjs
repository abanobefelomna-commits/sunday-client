import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canReadClass } from '../../src/server/access.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const directoryRoute = read('app/api/classes/directory/route.ts');
const classDetailRoute = read('app/api/classes/[id]/route.ts');
const classesPage = read('app/classes/page.tsx');
const i18n = read('app/lib/app-i18n.ts');

const baseAccess = {
  privileged: false,
  classIds: ['class-a'],
  userId: 'user-1',
  role: 'servant',
  servantId: 'servant-1',
  servantRole: 'خادم',
};

test('the directory lists every church class without sensitive data', () => {
  assert.match(directoryRoute, /if \(!user\) return unauthorized\(\)/);
  assert.match(directoryRoute, /FROM "classes"[\s\S]*"churchId" = \$1/);
  assert.match(
    directoryRoute,
    /if \(!canReadClass\(access, row\.id\)\) \{\s*return \{\s*id: row\.id,\s*name: row\.name,\s*grade: row\.grade,\s*canEnter: false as const,\s*\};/,
  );
  assert.match(directoryRoute, /\.\.\.row,\s*canEnter: true as const/);
  assert.doesNotMatch(directoryRoute, /childrenCount|servantsCount|"phone"|"email"/);
  assert.doesNotMatch(directoryRoute, /readScopeClassIds\(|hasBroadClassRead\(/);
});

test('class detail and every class-linked action stay permission-scoped', () => {
  assert.match(classDetailRoute, /if \(!canReadClass\(access, id\)\) return forbidden\(\)/);

  const guarded = [
    ['app/api/classes/[id]/library/route.ts', /canReadClass\(access/],
    ['app/api/class-problems/route.ts', /canReadClass\(access/],
    ['app/api/analytics/overview/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/follow-ups/route.ts', /canReadClass\(access, classId\)/],
    ['app/api/visitations/route.ts', /canReadClass\(access, child\.classId\)/],
    ['app/api/children/route.ts', /readScopeClassIds\(access\)/],
    ['app/api/attendance/route.ts', /canWriteClass\(access, classId\)/],
  ];
  for (const [file, pattern] of guarded) {
    assert.match(read(file), pattern, `${file} must keep its class scope guard`);
  }
  assert.match(
    read('src/server/followups.ts'),
    /canWriteClass\(access, child\.classId\)/,
    'creating a follow-up must check the child class write scope',
  );
});

test('the classes page renders locked classes as non-clickable cards', () => {
  assert.match(classesPage, /getClassDirectory/);
  assert.match(classesPage, /classItem\.canEnter === false/);
  assert.match(classesPage, /classes\.lockedNotice/);
  assert.doesNotMatch(classesPage, /childrenCount/);
  assert.doesNotMatch(classesPage, /servantsCount/);
  assert.match(i18n, /"classes\.lockedNotice": "هذا الفصل لا تخدم فيه"/);
});

test('the directory itself stays readable while unreadable class data does not', () => {
  const scoped = { ...baseAccess };
  assert.equal(canReadClass(scoped, 'class-a'), true);
  assert.equal(canReadClass(scoped, 'class-b'), false);
});
