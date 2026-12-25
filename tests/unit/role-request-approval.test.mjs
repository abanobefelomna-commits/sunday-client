import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const platformMigration = read('db/platform/021_privileged_role_requests.sql');
const tenantMigration = read('db/tenant/028_role_decision_notifications.sql');
const roleRequests = read('src/server/platform/role-requests.ts');
const decisions = read('src/server/super-admin/role-request-decisions.ts');
const apiRoute = read('app/api/super-admin/role-requests/route.ts');
const registerRoute = read('app/api/auth/register/route.ts');
const joinRoute = read('app/api/service-memberships/join/route.ts');
const registrationPage = read('app/components/auth/RegistrationExperience.tsx');
const joinPage = read('app/join-service/page.tsx');
const dashboard = read('app/super-admin/dashboard/page.tsx');
const superAdminNotifications = read('src/server/platform/super-admin-notifications.ts');
const notifications = read('src/server/notifications.ts');
const notificationsPage = read('app/notifications/page.tsx');
const api = read('app/lib/api.ts');
const translations = read('app/lib/app-i18n.ts');

test('privileged role requests are additive, queued once, and constrained to valid roles', () => {
  assert.match(platformMigration, /CREATE TABLE IF NOT EXISTS "privileged_role_requests"/);
  assert.match(platformMigration, /"requestedRole" IN \('admin', 'priest'\)/);
  assert.match(platformMigration, /"status" IN \('pending', 'approved', 'rejected'\)/);
  assert.match(
    platformMigration,
    /"requestedRole" = 'admin' AND "serviceKey" IN \('sunday_school', 'preparatory', 'secondary'\)/,
  );
  assert.match(platformMigration, /"requestedRole" = 'priest' AND "serviceKey" IS NULL/);
  assert.match(
    platformMigration,
    /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_privileged_role_requests_open"\s+ON "privileged_role_requests" \("churchId", "tenantUserId", "requestedRole", COALESCE\("serviceKey", ''\)\)\s+WHERE "status" = 'pending'/,
  );
  assert.match(platformMigration, /VALUES \('021_privileged_role_requests'\)/);
  assert.doesNotMatch(platformMigration, /\b(DELETE\s+FROM|DROP\s+(TABLE|COLUMN)|TRUNCATE)\b/i);
  // Only identifiers and display labels are stored.
  assert.doesNotMatch(platformMigration, /"password"|"token"|"churchCode"/);
});

test('role decision notification migration only widens the notification type list', () => {
  assert.match(tenantMigration, /DROP CONSTRAINT IF EXISTS "notifications_type_check"/);
  assert.match(tenantMigration, /ADD CONSTRAINT "notifications_type_check"/);
  assert.match(tenantMigration, /'role_decision'/);
  assert.match(tenantMigration, /VALUES \('028_role_decision_notifications'\)/);
  assert.doesNotMatch(tenantMigration, /\b(DELETE\s+FROM|DROP\s+(TABLE|COLUMN)|TRUNCATE)\b/i);
  assert.match(notifications, /\| 'role_decision';/);
  assert.match(notifications, /role_decision: 'churchCode'/);
  assert.match(notificationsPage, /role_decision:\s*\{[\s\S]*?labelKey: "notifications\.typeRoleDecision"/);
  assert.match(translations, /"notifications\.typeRoleDecision": "قرار طلب الدور"/);
  assert.match(translations, /"notifications\.typeRoleDecision": "Role request decision"/);
  assert.match(api, /\| 'role_decision';/);
});

test('role request data layer supports probing, deduping, atomic claiming, and reopening', () => {
  assert.match(roleRequests, /to_regclass\('privileged_role_requests'\)/);
  assert.match(roleRequests, /export function roleRequestsSupported/);
  assert.match(roleRequests, /if \(!isRoleRequestRole\(input\.requestedRole\)\)/);
  assert.match(roleRequests, /isRoleRequestServiceKey\(input\.serviceKey\)/);
  assert.match(roleRequests, /input\.requestedRole === 'priest' && input\.serviceKey !== null/);
  assert.match(roleRequests, /ON CONFLICT DO NOTHING/);
  assert.match(roleRequests, /WHERE "churchId" = \$1 AND "tenantUserId" = \$2 AND "requestedRole" = \$3/);
  assert.match(roleRequests, /AND "status" = 'pending'/);
  assert.match(roleRequests, /export async function claimRoleRequest/);
  assert.match(
    roleRequests,
    /WHERE "id" = \$1 AND "status" = 'pending'\s+RETURNING "id", "churchId", "tenantUserId"/,
  );
  assert.match(
    roleRequests,
    /SET "status" = 'pending', "decidedBy" = NULL, "decidedAt" = NULL/,
  );
  assert.match(roleRequests, /WHERE "id" = \$1 AND "status" = 'approved'/);
});

test('registration requests a privileged role without granting it', () => {
  // Client-supplied role intent is validated, then ignored whenever a code is present.
  assert.match(registerRoute, /!isRoleRequestRole\(body\.requestedRole\)/);
  assert.match(
    registerRoute,
    /const roleRequest: RoleRequestRole \| null =\s*!String\(body\.churchCode \?\? ''\)\.trim\(\) && isRoleRequestRole\(body\.requestedRole\)\s*\?\s*body\.requestedRole\s*:\s*null;/,
  );
  assert.match(registerRoute, /if \(roleRequest && !\(await roleRequestsSupported\(\)\)\)/);
  assert.match(registerRoute, /ROLE_REQUESTS_UNAVAILABLE/);
  // The account role is still derived only from a resolved admin/priest code.
  const roleResolution = registerRoute.slice(
    registerRoute.indexOf('// Role resolution'),
    registerRoute.indexOf('// An administrator code is bound to one service'),
  );
  assert.match(roleResolution, /const authorizedRole = resolvedCode\?\.role \?\? 'servant';/);
  assert.doesNotMatch(roleResolution, /body\.requestedRole|roleRequest/);
  // The request is recorded only after the account, membership and global index exist.
  const accountInsert = registerRoute.indexOf('INSERT INTO "users"');
  const roleRequestInsert = registerRoute.indexOf('await createRoleRequest({');
  const globalIndex = registerRoute.indexOf('await upsertUserMembership({');
  assert.ok(accountInsert > 0 && globalIndex > accountInsert && roleRequestInsert > globalIndex);
  assert.match(
    registerRoute,
    /requestedRole: roleRequest,\s*serviceKey: roleRequest === 'admin' \? \(requestedServiceKey \?\? DEFAULT_SERVICE_KEY\) : null,/,
  );
  assert.match(registerRoute, /await notifySuperAdminRoleRequested\(/);
  assert.match(registerRoute, /if \(created\.ok && created\.created\)/);
  assert.match(registerRoute, /roleRequestState = created\.ok \? 'pending' : 'failed';/);
  assert.match(registerRoute, /roleRequest: roleRequestState,/);
  assert.match(registerRoute, /تم إنشاء حسابك كخادم، وتم إرسال طلب الدور إلى المشرف العام للموافقة عليه\./);
  assert.match(registerRoute, /تم إنشاء حسابك كخادم، لكن تعذر إرسال طلب الدور\./);
});

test('join-service supports admin requests without a code but still validates codes when given', () => {
  const adminBranch = joinRoute.slice(
    joinRoute.indexOf("// ---- Administrator: needs a code issued for exactly this service"),
    joinRoute.indexOf('const outcome = await createServiceMembershipRequest({'),
  );
  assert.match(adminBranch, /if \(!rawCode\) \{/);
  assert.match(adminBranch, /if \(!\(await roleRequestsSupported\(\)\)\)/);
  assert.match(
    adminBranch,
    /requestedRole: 'admin',\s*serviceKey,/,
  );
  assert.match(adminBranch, /roleRequest: 'pending'/);
  assert.match(adminBranch, /await notifySuperAdminRoleRequested\(/);
  // The no-code branch returns before creating or promoting any membership.
  const noCodeReturn = adminBranch.indexOf("roleRequest: 'pending'");
  const membership = adminBranch.indexOf('resolved.purpose !== \'admin\'');
  assert.ok(noCodeReturn > 0 && membership > noCodeReturn);
  assert.match(adminBranch, /resolved\.purpose !== 'admin' \|\| resolved\.churchId !== churchId/);
  assert.match(adminBranch, /if \(codeService !== serviceKey\)/);
  assert.match(adminBranch, /consumeChurchRoleCode\(/);
  assert.match(joinRoute, /action: 'role_request\.created'/);
});

test('approval is the only path that grants the role and is atomic and recoverable', () => {
  assert.match(decisions, /claimRoleRequest\(input\.requestId, input\.decision, input\.actorId\)/);
  assert.match(decisions, /if \(!request\) return \{ ok: false, code: 'ALREADY_DECIDED' \};/);
  assert.match(decisions, /await reopenRoleRequest\(request\.id\)\.catch\(\(\) => null\);/);
  assert.match(decisions, /return \{ ok: false, code: 'APPLY_FAILED' \};/);
  assert.match(decisions, /await closeRoleRequestAsRejected\(request\.id\)/);
  assert.match(decisions, /if \(request\.requestedRole === 'admin' && !alreadyPriest\)/);
  assert.match(decisions, /role: 'admin',\s*status: 'active',[\s\S]*?overwrite: true/);
  assert.match(
    decisions,
    /UPDATE "users" SET "role" = \$2, "servantRole" = \$2, "updatedAt" = now\(\) WHERE "id" = \$1/,
  );
  assert.match(
    decisions,
    /UPDATE "servants" SET "role" = \$2, "updatedAt" = now\(\) WHERE "userId" = \$1 RETURNING "id"/,
  );
  assert.match(decisions, /reconcileServantLeadership\(servant\.id, label\)/);
  assert.match(decisions, /invalidateAccessContextCache\(request!\.tenantUserId\)/);
  assert.match(decisions, /if \(input\.decision === 'approved'\)/);
  assert.match(decisions, /await notifyApplicant\(request!, input\.decision\)/);
  assert.match(decisions, /'role_decision'/);
  assert.match(decisions, /role-request-decision:\$\{request\.id\}/);
  assert.match(decisions, /role_request\.approved' : 'role_request\.rejected'/);
});

test('Super Admin role-request API is guarded, same-origin, validated, and no-store', () => {
  assert.match(apiRoute, /export async function GET\(req: Request\)/);
  assert.match(apiRoute, /export async function POST\(req: Request\)/);
  assert.match(apiRoute, /const originError = requireSameOrigin\(req\);/);
  assert.equal((apiRoute.match(/await requireSuperAdmin\(req\)/g) || []).length, 2);
  assert.match(apiRoute, /const STATUSES = new Set\(\['pending', 'approved', 'rejected', 'all'\]\);/);
  assert.match(apiRoute, /if \(!UUID\.test\(id\) \|\| !decision\)/);
  assert.match(apiRoute, /decision === 'approve' \? 'approved' : body\?\.decision === 'reject' \? 'rejected' : null/);
  assert.match(apiRoute, /applySuperAdminRefreshCookies/);
  assert.match(apiRoute, /Cache-Control.*no-store/);
  assert.match(apiRoute, /ALREADY_DECIDED' \? 409/);
  assert.match(apiRoute, /code: 'ROLE_REQUESTS_UNAVAILABLE'/);
  assert.doesNotMatch(apiRoute, /localStorage|sessionStorage/);
});

test('Super Admin notifications point to the role-requests view without carrying secrets', () => {
  assert.match(superAdminNotifications, /export async function notifySuperAdminRoleRequested/);
  assert.match(superAdminNotifications, /'role_requested'/);
  assert.match(superAdminNotifications, /\/super-admin\/dashboard#role-requests/);
  assert.match(superAdminNotifications, /role-request:\$\{input\.requestId\}/);
  assert.match(superAdminNotifications, /ON CONFLICT \("dedupeKey"\) DO NOTHING/);
  assert.doesNotMatch(superAdminNotifications, /churchCode|password|token/i);
});

test('dashboard lists, filters, approves and rejects role requests without leftover forbidden copy', () => {
  assert.match(dashboard, /fetch\("\/api\/super-admin\/role-requests\?status=all&limit=100"/);
  assert.match(dashboard, /hash === "role-requests"/);
  assert.match(dashboard, /window\.location\.hash/);
  assert.match(dashboard, /link\.includes\("#role-requests"\)/);
  assert.match(dashboard, /activeTab === "role-requests"/);
  assert.match(dashboard, /filteredRoleRequests\.map/);
  assert.match(dashboard, /roleRequestFilterLabel\(filter\)/);
  assert.match(dashboard, /handleRoleRequestDecision\(request, "approve"\)/);
  assert.match(dashboard, /handleRoleRequestDecision\(request, "reject"\)/);
  assert.match(dashboard, /request\.status === "pending"/);
  assert.match(dashboard, /roleRequestsUnavailable/);
  assert.match(dashboard, /Migration 021/);
  assert.match(dashboard, /body: JSON\.stringify\(\{ id: request\.id, decision \}\)/);
  assert.match(dashboard, /setRoleRequestsUnavailable\(roleRequestsRes\.status === 503\)/);
  assert.match(dashboard, /pendingRoleRequests/);
  assert.doesNotMatch(dashboard, /class_leader|classLeader|Class Leader/);
  assert.doesNotMatch(dashboard, /دعوة قائد فصل|قائد فصل/);
  assert.doesNotMatch(dashboard, /localStorage|sessionStorage/);
});

test('registration and join-service UIs expose the no-code request path clearly', () => {
  assert.match(registrationPage, /const \[requestMode, setRequestMode\] = useState\(false\);/);
  assert.match(registrationPage, /data-request-role/);
  assert.match(registrationPage, /setRequestMode\(true\)/);
  assert.match(
    registrationPage,
    /requestMode && !registration && \(selectedRole === "admin" \|\| selectedRole === "priest"\)\s*\?\s*selectedRole\s*:\s*undefined/,
  );
  assert.match(registrationPage, /if \(showCodeEntry && !registration && !requestMode\)/);
  assert.match(registrationPage, /if \(requestMode\) \{\s*setRequestMode\(false\);/);
  assert.match(api, /roleRequest\?: 'pending' \| 'failed' \| null;/);
  assert.match(joinPage, /رمز المسؤول \(اختياري\)/);
  assert.match(joinPage, /Administrator code \(optional\)/);
  assert.match(joinPage, /churchCode: effectiveRole === "admin" \? code\.trim\(\) \|\| undefined : undefined/);
});
