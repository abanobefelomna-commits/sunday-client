import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const route = read('app/api/auth/register/route.ts');
const redemption = read('src/server/platform/church-code-redemption.ts');
const resolver = read('src/server/platform/registration-codes.ts');
const approval = read('app/api/class-leader-requests/route.ts');

test('open registration without a code creates only a regular servant in a resolved church', () => {
  assert.doesNotMatch(route, /if \(!rawChurchCode && !leadershipRequestIntent\)/);
  assert.match(route, /hostIdentifiesTenant/);
  assert.match(route, /const authorizedRole = resolvedCode\?\.role \?\? 'servant'/);
  assert.match(route, /const accountRole: 'servant' \| 'admin' \| 'priest'/);
  assert.doesNotMatch(route, /body\.role\b/);
  assert.doesNotMatch(route, /submittedRole|body\.servantRole/);
  assert.match(route, /requestClassLeadership\?: boolean/);
  assert.match(route, /'{}'::users_grades_enum\[\]/);
  assert.match(route, /signAccessToken\(payload\)/);
  assert.match(route, /issueRefreshToken\(user\.id\)/);
  assert.match(route, /VALUES \(uuid_generate_v4\(\), \$1, \$2, false, true/);
});

test('class requests stay pending until manager approval and grant no class early', () => {
  assert.match(route, /INSERT INTO "class_leadership_requests"/);
  assert.match(route, /status', 'pending'|'pending', now\(\)/);
  assert.match(route, /requestKind === 'membership' \? CLASS_MEMBERSHIP_REQUEST_NOTE : null/);
  assert.doesNotMatch(route, /INSERT INTO "servants_classes"/);
  assert.doesNotMatch(route, /INSERT INTO "class_leaders"/);
  assert.doesNotMatch(route, /claimPendingClassLeadership/);
  assert.match(approval, /u\."role" = 'servant' AND u\."isActive" = true/);
  assert.doesNotMatch(approval, /emailVerified/);
  assert.match(approval, /c\."grade"::text <> 'general'/);
  assert.match(approval, /action === 'approve'/);
});

test('retired servant and class-leader invitation codes are rejected explicitly', () => {
  assert.match(route, /const RETIRED_CODE_MESSAGE = 'لا حاجة لكود، اختر دورك';/);
  assert.match(
    route,
    /if \(resolvedCode\.purpose === 'join' \|\| resolvedCode\.purpose === 'class_leader'\) \{\s*return badRequest\(RETIRED_CODE_MESSAGE\);\s*\}/,
  );
  assert.doesNotMatch(route, /consumeChurchJoinCode/);
  assert.doesNotMatch(route, /releaseChurchJoinCode/);
});

test('privileged roles are granted only by an atomically consumed matching code', () => {
  assert.match(route, /consumeChurchRoleCode\(/);
  assert.match(route, /purpose: codePurpose/);
  assert.match(route, /codePurpose === 'admin' \|\| codePurpose === 'priest'/);
  assert.match(resolver, /export async function resolveRegistrationCode/);
  assert.match(resolver, /admin: 'admin'/);
  assert.match(resolver, /priest: 'priest'/);
  assert.match(redemption, /export async function consumeChurchRoleCode/);
  assert.match(redemption, /"revoked" = true/);
  assert.match(redemption, /"maxUses" IS NULL OR "usedCount" < "maxUses"/);
  assert.match(redemption, /"expiresAt" IS NULL OR "expiresAt" > now\(\)/);
});

test('a requested class must belong to the resolved church', () => {
  assert.match(route, /const requestedClassId = typeof body\.classId === 'string'/);
  assert.match(route, /WHERE "id" = \$1 AND "churchId" = \$2/);
  assert.match(route, /return badRequest\('الفصل المختار غير متاح في هذه الكنيسة'\)/);
  assert.match(route, /resolvedCode\.churchId !== tenant\.churchId/);
});
