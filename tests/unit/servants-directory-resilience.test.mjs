import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canViewServantContact } from '../../src/server/access.ts';
import { servantDirectoryServiceClause } from '../../src/server/servants.ts';
import { resolveRequestedServiceId } from '../../src/server/services.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');
const servantsRoute = read('app/api/servants/route.ts');

const SUNDAY = '11111111-1111-4111-8111-111111111111';
const PREPARATORY = '22222222-2222-4222-8222-222222222222';
const SECONDARY = '33333333-3333-4333-8333-333333333333';

const baseAccess = {
  privileged: false,
  classIds: ['class-a'],
  userId: 'user-1',
  role: 'servant',
  servantId: 'servant-1',
  servantRole: 'خادم',
};

test('legacy tenants without migration 023 never reference the services tables', () => {
  const clause = servantDirectoryServiceClause(false);

  // PostgreSQL plans every referenced relation even when a parameter would
  // short-circuit the branch, so a missing table must remove the whole clause.
  assert.doesNotMatch(clause, /services|user_service_memberships|serviceId/);
  assert.match(clause, /\$5::uuid\[\] IS NULL/);
});

test('service-aware tenants keep the class and membership service scope', () => {
  const clause = servantDirectoryServiceClause(true);

  assert.match(clause, /scoped_class\."serviceId" = ANY\(\$5::uuid\[\]\)/);
  assert.match(clause, /FROM "user_service_memberships" membership/);
  assert.match(clause, /membership\."status" = 'active'/);
});

test('the servant directory route guards a missing services schema', () => {
  assert.match(servantsRoute, /hasServicesSchema/);
  assert.match(servantsRoute, /servantDirectoryServiceClause\(/);
  assert.match(servantsRoute, /serviceFilterIds \? await hasServicesSchema\(\) : false/);
  assert.match(servantsRoute, /COUNT\(\*\) OVER\(\)::int AS "totalCount"/);
  assert.doesNotMatch(servantsRoute, /SELECT DISTINCT\s+s\."id"/);
  assert.match(servantsRoute, /const \[classRows, transferRows\].*await Promise\.all/s);
  assert.doesNotMatch(servantsRoute.slice(0, servantsRoute.indexOf('async function POSTHandler')), /await ensureDefaultClasses\(\)/);

  // A failure may be logged, but never the full error object (which can carry
  // query parameters, contact details, and row data).
  assert.match(servantsRoute, /error instanceof Error \? error\.message : 'unknown error'/);
  assert.doesNotMatch(servantsRoute, /console\.error\('Get servants error:', error\)/);
  assert.match(servantsRoute, /return serverError\('فشل جلب قائمة الخدام'\)/);
});

test('the directory still strips contact fields for readers without permission', () => {
  assert.match(servantsRoute, /const canViewContact = canViewServantContact\(access\)/);
  assert.match(servantsRoute, /\.\.\.\(canViewContact \? \{ phone, email \} : \{\}\)/);
});

test('all four account shapes resolve contact visibility correctly', () => {
  // Plain servant: directory visible, contacts hidden.
  assert.equal(canViewServantContact(baseAccess), false);
  // Class leader: manages a class but never sees the contact book.
  assert.equal(
    canViewServantContact({
      ...baseAccess,
      servantRole: 'قائد فصل',
      ledClassIds: ['class-a'],
    }),
    false,
  );
  // Priests and administrators are privileged.
  assert.equal(canViewServantContact({ ...baseAccess, privileged: true, role: 'priest' }), true);
  assert.equal(canViewServantContact({ ...baseAccess, privileged: true, role: 'admin' }), true);
  // An explicit write grant is the only non-privileged way to see contacts.
  assert.equal(canViewServantContact({ ...baseAccess, permissions: ['servants.write'] }), true);
});

test('service selection resolves the three services independently', () => {
  const access = {
    serviceScoped: true,
    allServices: false,
    serviceIds: [SUNDAY, PREPARATORY],
    adminServiceIds: [PREPARATORY],
    serviceKeyById: {
      [SUNDAY]: 'sunday_school',
      [PREPARATORY]: 'preparatory',
      [SECONDARY]: 'secondary',
    },
  };

  assert.deepEqual(resolveRequestedServiceId(access, 'sunday_school'), {
    ok: true,
    serviceId: SUNDAY,
  });
  assert.deepEqual(resolveRequestedServiceId(access, 'preparatory'), {
    ok: true,
    serviceId: PREPARATORY,
  });
  assert.deepEqual(resolveRequestedServiceId(access, 'secondary'), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
});
