import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('only a priest of the same church can list or decide role requests', () => {
  const route = read('app/api/role-requests/route.ts');
  assert.match(route, /access\.role !== 'priest'/);
  assert.match(route, /requireSameOrigin\(req\)/);
  assert.match(route, /listPendingRoleRequestsForChurch\(churchId\)/);
  assert.match(route, /isPendingRoleRequestOfChurch\(requestId, churchId, user\.sub\)/);
});

test('new requests go to the church priests, and to the Super Admin only without one', () => {
  const routing = read('src/server/role-request-routing.ts');
  assert.match(routing, /"role" = 'priest'/);
  assert.match(routing, /notifySuperAdminRoleRequested/);
  for (const file of ['app/api/auth/register/route.ts', 'app/api/service-memberships/join/route.ts']) {
    assert.match(read(file), /notifyRoleRequestReviewers\(/, file);
  }
});

test('approval casts the role: users.role is an enum and servantRole is text', () => {
  const decisions = read('src/server/super-admin/role-request-decisions.ts');
  assert.match(decisions, /"role" = \$2::text::"users_role_enum", "servantRole" = \$2::text/);
});
