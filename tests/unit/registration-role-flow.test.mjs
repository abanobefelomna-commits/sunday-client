import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const page = read('app/components/auth/RegistrationExperience.tsx');
const api = read('app/lib/api.ts');
const route = read('app/api/auth/register/route.ts');
const translations = read('app/lib/app-i18n.ts');
const membershipRoute = read('app/api/servants/[id]/route.ts');
const classRequestsRoute = read('app/api/class-leader-requests/route.ts');
const servantsPage = read('app/servants/page.tsx');
const membershipTools = read('app/servants/church-membership-tools.tsx');
const dashboard = read('app/super-admin/dashboard/page.tsx');
const provisioning = read('src/server/platform/provisioning.ts');

test('role selection offers four paths with no code field for servant or class leader', () => {
  for (const role of ['servant', 'class_leader', 'admin', 'priest']) {
    assert.match(page, new RegExp(`role: "${role}"`));
  }
  assert.match(page, /showRoleSelection && \(/);
  assert.match(
    page,
    /const needsClass = selectedRole === "servant" \|\| selectedRole === "class_leader";/,
  );
  // The service step sits between role and code entry, so code entry and the
  // form are only shown once the service is confirmed (or not required).
  assert.match(
    page,
    /const showCodeEntry =\s*\(selectedRole === "admin" \|\| selectedRole === "priest"\) && serviceReady;/,
  );
  assert.match(
    page,
    /const showRegistrationForm = Boolean\(\s*registration \|\|\s*\(\(selectedRole === "servant" \|\| selectedRole === "class_leader"\) && serviceReady\) \|\|\s*\(requestMode &&\s*selectedRole !== null &&\s*CODE_ROLES\.includes\(selectedRole\) &&\s*serviceReady\),?\s*\);/,
  );
  // A priest registers once for the whole church, so the service step skips them.
  assert.match(
    page,
    /const roleUsesService = selectedRole !== null && selectedRole !== "priest";/,
  );
  assert.match(translations, /"register\.chooseServant": "أنا خادم"/);
  assert.match(translations, /"register\.chooseClassLeader": "أنا قائد فصل"/);
  assert.match(translations, /"register\.chooseAdmin": "أنا مسؤول"/);
  assert.match(translations, /"register\.choosePriest": "أنا أب كاهن"/);
  assert.match(translations, /"register\.chooseServant": "I'm a servant"/);
});

test('servant and class-leader registration never validates a church code', () => {
  const selectRole = page.slice(page.indexOf('const selectRole'), page.indexOf('const returnToRoleSelection'));
  assert.ok(selectRole.length > 0, 'selectRole handler must exist');
  assert.doesNotMatch(selectRole, /fetch\(|\/api\/auth\/church-code/);

  // The code lookup exists only for the bootstrap handoff and the explicit
  // admin/priest validation button.
  assert.equal((page.match(/\/api\/auth\/church-code/g) || []).length, 2);
  const validate = page.slice(page.indexOf('const validateChurchCode'), page.indexOf('const selectRole'));
  assert.match(validate, /if \(!selectedRole \|\| !CODE_ROLES\.includes\(selectedRole\)\)/);
  assert.match(validate, /const codeRole: "admin" \| "priest"/);
  assert.match(page, /await fetch\(`\/api\/public\/church-classes\$\{query\}`/);
  assert.match(page, /requestClassLeadership: selectedRole === "class_leader" \|\| undefined/);
  assert.doesNotMatch(page, /register\.classLeaderNoCode/);
  assert.doesNotMatch(translations, /register\.classLeaderNoCode/);
});

test('server derives only admin/priest roles from codes and rejects retired codes', () => {
  assert.match(route, /const RETIRED_CODE_MESSAGE = 'لا حاجة لكود، اختر دورك';/);
  assert.match(route, /if \(resolvedCode\.purpose === 'join' \|\| resolvedCode\.purpose === 'class_leader'\)/);
  assert.match(route, /return badRequest\(RETIRED_CODE_MESSAGE\)/);
  assert.match(route, /const authorizedRole = resolvedCode\?\.role \?\? 'servant';/);
  assert.match(route, /const isPrivileged = authorizedRole === 'admin' \|\| authorizedRole === 'priest';/);
  assert.match(route, /const accountRole: 'servant' \| 'admin' \| 'priest' = isPrivileged/);
  assert.match(route, /: 'servant';/);
  assert.match(route, /if \(resolvedCode && \(codePurpose === 'admin' \|\| codePurpose === 'priest'\)\)/);
  assert.match(route, /consumeChurchRoleCode\(/);
  assert.doesNotMatch(route, /body\.role\b/);
  assert.doesNotMatch(route, /body\.servantRole\b/);
  assert.match(route, /grades\?: unknown/);
  assert.match(route, /role\?: unknown/);
});

test('requested class must exist and be active in the resolved church', () => {
  assert.match(route, /if \(!isUuid\(requestedClassId\)\)/);
  assert.match(route, /FROM "classes"\s+WHERE "id" = \$1 AND "churchId" = \$2/);
  assert.match(route, /AND "deletedAt" IS NULL AND "isActive" = true/);
  assert.match(route, /return badRequest\('الفصل المختار غير متاح في هذه الكنيسة'\)/);
  assert.match(route, /if \(leadershipRequestIntent && requestedClass\.grade === 'general'\)/);
});

test('registration stores the requested class as a pending request only', () => {
  assert.match(route, /'{}'::users_grades_enum\[\]/);
  assert.doesNotMatch(route, /INSERT INTO "servants_classes"/);
  assert.doesNotMatch(route, /INSERT INTO "class_leaders"/);
  assert.doesNotMatch(route, /grades:\s*(?:body|requested|\[)/);
  assert.match(route, /servantRole: user\.servantRole \|\| undefined/);
  assert.match(route, /INSERT INTO "class_leadership_requests"/);
  assert.match(route, /requestKind === 'membership' \? CLASS_MEMBERSHIP_REQUEST_NOTE : null/);
  assert.match(route, /ON CONFLICT \("userId", "classId"\) WHERE "status" = 'pending' DO NOTHING/);
  assert.match(route, /تم تسجيلك، وسيؤكد المسؤول فصلك\./);
  assert.match(route, /تم تسجيلك، وسيؤكد المسؤول طلب قيادة الفصل\./);
});

test('membership approval grants the class only; leadership approval is separate', () => {
  assert.match(classRequestsRoute, /classRequestKind\(candidate\.decisionNote\)/);
  const membershipStart = classRequestsRoute.indexOf("if (kind === 'membership') {");
  assert.ok(membershipStart > -1, 'membership approval branch must exist');
  const leadershipStart = classRequestsRoute.indexOf(
    "const request = await queryOne<{ id: string; userId: string; servantId: string; classId: string }>(",
    membershipStart,
  );
  assert.ok(leadershipStart > membershipStart, 'leadership branch must follow membership branch');
  const membershipBranch = classRequestsRoute.slice(membershipStart, leadershipStart);
  assert.match(membershipBranch, /INSERT INTO "servants_classes"/);
  assert.match(membershipBranch, /ON CONFLICT DO NOTHING/);
  assert.doesNotMatch(membershipBranch, /INSERT INTO "class_leaders"/);
  assert.doesNotMatch(membershipBranch, /leadServantId" = /);
  assert.match(membershipBranch, /action: 'class_membership_request\.approved'/);
  assert.match(classRequestsRoute, /action: 'class_leadership_request\.approved'/);
});

test('promotion and transfer are server-guarded and immediately effective', () => {
  assert.match(
    membershipRoute,
    /const MEMBERSHIP_ACTIONS = new Set\(\[\s*'promote',\s*'cancel-promotion',\s*'transfer',\s*'cancel-transfer',\s*\]\);/,
  );
  assert.match(membershipRoute, /if \(!canManagePrivilegedServants\(access\)\)/);
  assert.match(membershipRoute, /return forbidden\('هذا الإجراء متاح للمسؤول والكاهن فقط'\)/);
  assert.match(membershipRoute, /record\.userId === access\.userId/);
  assert.match(membershipRoute, /if \(isPrivilegedServantRole\(record\.role\)\)/);
  assert.match(membershipRoute, /UPDATE "servants" SET "role" = 'قائد فصل'/);
  assert.match(membershipRoute, /UPDATE "servants" SET "role" = 'خادم'/);
  assert.match(membershipRoute, /action: 'servant\.promoted'/);
  assert.match(membershipRoute, /action: 'servant\.promotion_cancelled'/);
  assert.match(membershipRoute, /action: 'servant\.transferred'/);
  assert.match(membershipRoute, /action: 'servant\.transfer_cancelled'/);
  assert.match(membershipRoute, /DELETE FROM "class_leaders"/);
  assert.match(membershipRoute, /INSERT INTO "servants_classes"/);
});

test('the servants page exposes membership actions to admins and priests only', () => {
  assert.match(servantsPage, /const canUseMemberActions = \(servant: ServantItem\) =>\s*isAdminOrPriest &&/);
  assert.match(servantsPage, /handleCardDoubleClick/);
  assert.match(servantsPage, /handleCardLongPressStart/);
  assert.match(servantsPage, /onDoubleClick=\{\(event\) => handleCardDoubleClick\(s, event\)\}/);
  assert.match(servantsPage, /setMemberMenuId\(servant\.id\)/);
  assert.match(servantsPage, /"ترقيته لقائد فصل"/);
  assert.match(servantsPage, /نقله لفصل/);
  assert.match(servantsPage, /"إلغاء الترقية"/);
  assert.match(servantsPage, /إلغاء النقل/);
  assert.match(servantsPage, /updateServantMembership\(/);
  assert.doesNotMatch(servantsPage, /\/api\/churches\/code/);
  assert.doesNotMatch(servantsPage, /class-leader-invitations/);
});

test('servant-code UI and copy are removed from membership tools and the codes dashboard', () => {
  assert.doesNotMatch(membershipTools, /MembershipCode|ClassLeaderInvitation/);
  assert.doesNotMatch(membershipTools, /\/api\/churches\/code/);
  assert.doesNotMatch(membershipTools, /class-leader-invitations/);
  assert.match(membershipTools, /kind: "membership" \| "leadership"/);

  assert.doesNotMatch(dashboard, /class_leader|classLeader|Class Leader/);
  assert.doesNotMatch(dashboard, /دعوة قائد فصل|قائد فصل/);
  assert.doesNotMatch(dashboard, /"join"/);
  assert.doesNotMatch(dashboard, /رمز عضوية الكنيسة|عضوية\/الخادم|Membership\/Servant/);
  assert.match(dashboard, /رمز تسجيل للمسؤول/);
  assert.match(dashboard, /رمز تسجيل للأب الكاهن/);

  assert.doesNotMatch(provisioning, /notifyChurchCodeRecipients/);
  assert.doesNotMatch(provisioning, /section=church-code/);
  assert.doesNotMatch(provisioning, /notify_church_code/);
});

test('registration client sends no role, grades, or class list', () => {
  const start = page.indexOf('const result = await registerUser({');
  const end = page.indexOf('\n      });', start);
  assert.ok(start >= 0 && end > start, 'registration payload must exist');
  const payload = page.slice(start, end);
  assert.doesNotMatch(payload, /^\s*role\s*:/m);
  assert.doesNotMatch(payload, /^\s*grades\s*:/m);
  assert.doesNotMatch(payload, /^\s*classIds\s*:/m);
  assert.match(payload, /classId: needsClass \? classId : undefined/);

  const registerUserStart = api.indexOf('export async function registerUser');
  const registerUserEnd = api.indexOf('export async function getCurrentUser', registerUserStart);
  const registerUser = api.slice(registerUserStart, registerUserEnd);
  assert.doesNotMatch(registerUser, /\brole\s*:/);
  assert.doesNotMatch(registerUser, /\bgrades\s*:/);
  assert.match(registerUser, /classId\?: string/);
  assert.match(api, /export async function updateServantMembership/);
});
