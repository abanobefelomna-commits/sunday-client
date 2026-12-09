import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../../app/api/auth/register/route.ts', import.meta.url), 'utf8');
const redemption = readFileSync(
  new URL('../../src/server/platform/church-code-redemption.ts', import.meta.url),
  'utf8',
);
const resolver = readFileSync(
  new URL('../../src/server/platform/registration-codes.ts', import.meta.url),
  'utf8',
);

test('open registration derives the tenant from slug or host and grants only a servant role', () => {
  assert.match(route, /const openJoin = !resolvedCode;/);
  assert.match(route, /if \(!rawChurchCode && !explicitSlug\)/);
  assert.match(route, /hostIdentifiesTenant/);
  assert.match(route, /const authorizedRole = resolvedCode\?\.role \?\? 'servant'/);
  // A client cannot ask for a privileged role without a resolved code.
  assert.match(
    route,
    /if \(!rawChurchCode && \(submittedRole === 'admin' \|\| submittedRole === 'priest'\)\)/,
  );
});

test('class-leader registration rolls back if its approval request is not recorded', () => {
  assert.match(route, /if \(!leadershipRequest\) \{\s+throw new Error/);
  assert.match(
    route,
    /class leadership request creation failed:[\s\S]*?await rollbackRegistration\(\);[\s\S]*?await releaseReservedCodes\(\);[\s\S]*?return serverError\('تعذر تسجيل طلب قيادة الفصل/,
  );
});

test('an invited class leader is assigned the class named by the resolved code', () => {
  assert.match(route, /const invitedClassLeader = codePurpose === 'class_leader'/);
  assert.match(route, /resolvedCode\?\.classId/);
  assert.match(route, /FROM "classes"[\s\S]*?"churchId" = \$2/);
  assert.match(route, /INSERT INTO "class_leaders"/);
  assert.match(route, /INSERT INTO "servants_classes"/);
});

test('privileged roles are granted only by an atomically consumed code', () => {
  assert.match(route, /consumeChurchRoleCode\(/);
  assert.match(route, /purpose: codePurpose/);
  assert.match(resolver, /export async function resolveRegistrationCode/);
  assert.match(resolver, /admin: 'admin'/);
  assert.match(resolver, /priest: 'priest'/);
  assert.match(redemption, /export async function consumeChurchRoleCode/);
  assert.match(redemption, /"revoked" = true/);
  assert.match(redemption, /"maxUses" IS NULL OR "usedCount" < "maxUses"/);
  assert.match(redemption, /"expiresAt" IS NULL OR "expiresAt" > now\(\)/);
});
