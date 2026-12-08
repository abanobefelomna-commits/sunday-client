import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../../app/api/auth/register/route.ts', import.meta.url), 'utf8');
const redemption = readFileSync(
  new URL('../../src/server/platform/church-code-redemption.ts', import.meta.url),
  'utf8',
);

test('ordinary registration requires a reusable church membership code', () => {
  assert.match(route, /const openJoin = !rawChurchCode;/);
  assert.match(route, /!rawChurchCode && !privilegedRegistration/);
  assert.match(route, /classLeaderRequest/);
  assert.match(route, /class_leadership_requests/);
});

test('class-leader registration rolls back if its approval request is not recorded', () => {
  assert.match(route, /if \(!leadershipRequest\) \{\s+throw new Error/);
  assert.match(
    route,
    /class leadership request creation failed:[\s\S]*?await rollbackRegistration\(\);[\s\S]*?await releaseReservedCodes\(\);[\s\S]*?return serverError\('تعذر تسجيل طلب قيادة الفصل/,
  );
});

test('privileged registration keeps the host or explicit church fallback', () => {
  assert.match(route, /Privileged registration uses only/);
  assert.match(route, /hostIdentifiesTenant/);
});

test('privileged roles still require a single-use role code', () => {
  assert.match(route, /if \(isPrivileged\) \{\s+if \(!suppliedRoleCode/);
  // Consumption moved into the audited atomic redemption helper.
  assert.match(route, /consumeChurchRoleCode\(/);
  assert.match(redemption, /export async function consumeChurchRoleCode/);
  assert.match(redemption, /"revoked" = true/);
  assert.match(redemption, /"maxUses" IS NULL OR "usedCount" < "maxUses"/);
  assert.match(redemption, /"expiresAt" IS NULL OR "expiresAt" > now\(\)/);
});
