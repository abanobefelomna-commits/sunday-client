import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ACCESS_CONTEXT_TTL_MS,
  getCachedAccessContext,
  invalidateAccessContextCache,
  setCachedAccessContext,
} from '../../src/server/access-cache.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

function sampleAccess(userId, role = 'servant') {
  return {
    privileged: role === 'admin' || role === 'priest',
    classIds: ['class-1'],
    ledClassIds: [],
    userId,
    role,
    servantId: 'servant-1',
    servantRole: 'خادم',
    permissions: ['attendance.write'],
    readAllClasses: false,
    serviceIds: ['svc-1'],
    adminServiceIds: [],
    allServices: false,
    serviceScoped: false,
    serviceKeyById: { 'svc-1': 'sunday_school' },
    availableServices: [{ id: 'svc-1', key: 'sunday_school', name: 'مدارس الأحد' }],
    selectedServiceId: null,
    selectedServiceKey: null,
  };
}

test('access context cache keeps a 15-second TTL, clones snapshots, and invalidates selectively or globally', () => {
  assert.equal(ACCESS_CONTEXT_TTL_MS, 15_000);
  const source = read('src/server/access-cache.ts');
  assert.match(source, /ACCESS_CONTEXT_TTL_MS = 15_000/);
  assert.match(source, /current serverless instance/i);
  assert.match(source, /15 seconds/i);

  invalidateAccessContextCache();
  const now = 1_000_000;
  setCachedAccessContext('church-1', 'user-a', sampleAccess('user-a'), now);
  setCachedAccessContext('church-1', 'user-b', sampleAccess('user-b'), now);

  // Within TTL: returns cloned snapshot
  const hitA = getCachedAccessContext('church-1', 'user-a', now + 14_999);
  assert.ok(hitA);
  assert.equal(hitA.userId, 'user-a');
  hitA.classIds.push('tampered');
  assert.deepEqual(getCachedAccessContext('church-1', 'user-a', now + 14_999)?.classIds, ['class-1']);

  // At/after 15s TTL: expires automatically (max delay on other instances)
  assert.equal(getCachedAccessContext('church-1', 'user-a', now + 15_000), null);

  // Targeted invalidation clears only the target user
  setCachedAccessContext('church-1', 'user-a', sampleAccess('user-a'), now);
  invalidateAccessContextCache('user-a');
  assert.equal(getCachedAccessContext('church-1', 'user-a', now + 100), null);
  assert.ok(getCachedAccessContext('church-1', 'user-b', now + 100));

  // Global invalidation clears remaining users
  invalidateAccessContextCache();
  assert.equal(getCachedAccessContext('church-1', 'user-b', now + 100), null);
});

test('invalidateAccessContextCache is exported from middleware and called on every access-changing route', () => {
  const middleware = read('src/server/middleware.ts');
  assert.match(middleware, /export \{ ACCESS_CONTEXT_TTL_MS, invalidateAccessContextCache \} from '\.\/access-cache'/);

  const routes = [
    'app/api/users/[id]/route.ts',
    'app/api/users/[id]/password/route.ts',
    'app/api/auth/reset-password/route.ts',
    'app/api/auth/register/route.ts',
    'app/api/servants/[id]/route.ts',
    'app/api/class-leader-requests/route.ts',
    'app/api/classes/[id]/route.ts',
    'app/api/classes/[id]/priests/route.ts',
    'app/api/service-memberships/route.ts',
    // The Super Admin services route is a 410 tombstone that no longer mutates
    // access, so it is intentionally not listed here.
  ];

  for (const route of routes) {
    const source = read(route);
    assert.match(
      source,
      /invalidateAccessContextCache\(/,
      `${route} must call invalidateAccessContextCache on access mutations`,
    );
  }
});
