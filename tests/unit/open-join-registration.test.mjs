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

test('open registration without a code creates only a regular servant in a resolved church', () => {
  assert.doesNotMatch(route, /if \(!rawChurchCode && !leadershipRequestIntent\)/);
  assert.match(route, /hostIdentifiesTenant/);
  assert.match(route, /const authorizedRole = resolvedCode\?\.role \?\? 'servant'/);
  assert.match(route, /requestClassLeadership\?: boolean/);
  assert.match(route, /const pendingClassLeaderRequest = !resolvedCode && leadershipRequestIntent/);
  assert.match(route, /: invitedClassLeader\s*\? 'class_leader'\s*: 'servant'/);
  assert.match(route, /resolvedCode && Array\.isArray\(grades\)[\s\S]*?: \[\]/);
  assert.match(route, /signAccessToken\(payload\)/);
  assert.match(route, /issueRefreshToken\(user\.id\)/);
  assert.match(route, /VALUES \(uuid_generate_v4\(\), \$1, \$2, false, true/);
  assert.doesNotMatch(route, /submittedRole|body\.servantRole/);
});

test('class-leader registration requests stay pending until manager approval', () => {
  assert.match(route, /if \(!leadershipRequest\) \{\s+throw new Error/);
  assert.match(
    route,
    /INSERT INTO "class_leadership_requests"[\s\S]*?RETURNING "id"/,
  );
  assert.match(route, /grades\[0\] === 'general'/);
  assert.match(
    route,
    /class leadership request creation failed:[\s\S]*?await rollbackRegistration\(\);[\s\S]*?await releaseReservedCodes\(\);[\s\S]*?return serverError\('تعذر تسجيل طلب قيادة الفصل/,
  );
  assert.doesNotMatch(route, /claimPendingClassLeadership/);
  const approval = readFileSync(new URL('../../app/api/class-leader-requests/route.ts', import.meta.url), 'utf8');
  assert.match(approval, /u\."role" = 'servant' AND u\."isActive" = true/);
  assert.doesNotMatch(approval, /emailVerified/);
  assert.match(approval, /c\."grade"::text <> 'general'/);
  assert.match(approval, /action === 'approve'/);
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
