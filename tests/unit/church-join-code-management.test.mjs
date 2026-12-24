import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('Super Admin join-code endpoints are guarded and write operations are same-origin protected', () => {
  const listRoute = read('app/api/super-admin/church-join-codes/route.ts');
  const churchRoute = read('app/api/super-admin/church-join-codes/[churchId]/route.ts');
  const fullCodeRoute = read('app/api/super-admin/church-join-codes/code/[codeId]/route.ts');

  assert.match(listRoute, /requireSuperAdmin/);
  assert.match(listRoute, /Cache-Control.*no-store/);
  assert.match(listRoute, /readiness/);
  assert.match(churchRoute, /requireSuperAdmin/);
  assert.equal((churchRoute.match(/requireSameOrigin\(req\)/g) || []).length, 2);
  assert.match(churchRoute, /UUID_PATTERN/);
  assert.match(churchRoute, /body\.action !== 'rotate'/);
  assert.match(fullCodeRoute, /requireSuperAdmin/);
  assert.equal((fullCodeRoute.match(/requireSameOrigin\(req\)/g) || []).length, 3);
  assert.match(fullCodeRoute, /getChurchCodeForSuperAdmin\(codeId\)/);
  assert.match(fullCodeRoute, /no-store, private/);
  assert.doesNotMatch(fullCodeRoute, /searchParams\.get\(['"]churchId/);
});

test('join-code management reuses church_codes and never audits plaintext codes', () => {
  const service = read('src/server/super-admin/church-join-codes.ts');

  assert.match(service, /FROM "church_codes"/);
  assert.match(service, /UPDATE "church_codes"/);
  assert.match(service, /INSERT INTO "church_codes"/);
  assert.match(service, /FOR UPDATE/);
  assert.match(service, /church_join_code\.rotated/);
  assert.match(service, /church_join_code\.revoked/);
  assert.match(service, /'join'.*'admin'.*'priest'/s);
  assert.match(service, /"purpose" = \$2/);
  assert.doesNotMatch(service, /after:\s*\{[^}]*code\s*[,}]/);
  assert.match(service, /WHERE c\."status" <> 'archived'/);
  const listing = service.slice(service.indexOf('export async function listChurchJoinCodes'), service.indexOf('export async function getChurchCodeForSuperAdmin'));
  assert.match(listing, /left\(cc\."code", 5\)/);
  assert.doesNotMatch(listing, /cc\."code" AS "code"/);
  assert.match(listing, /VALUES \('admin'\), \('priest'\)/);
  assert.doesNotMatch(listing, /class_leader/);
  assert.match(service, /requireMigration\(readiness\.migration008Applied, '008'\)/);
  assert.match(service, /cc\."maxUses"/);
});

test('dashboard reveals and copies each authorized full code and uses server statistics', () => {
  const dashboard = read('app/super-admin/dashboard/page.tsx');
  const statsService = read('src/server/super-admin/dashboard-stats.ts');
  const statsRoute = read('app/api/super-admin/dashboard-stats/route.ts');

  assert.match(dashboard, /fetch\("\/api\/super-admin\/dashboard-stats", \{ cache: "no-store" \}\)/);
  assert.match(dashboard, /getFullChurchCode\(/);
  assert.match(dashboard, /handleCopyChurchCode/);
  assert.match(dashboard, /handleRevealChurchCode/);
  assert.match(dashboard, /handleRotateJoinCode/);
  assert.match(dashboard, /Legacy hash-only code/);
  assert.match(dashboard, /handleRevealCreationCode/);
  assert.match(dashboard, /getFullCreationCode/);
  assert.match(dashboard, /activeByType\.administrator/);
  assert.match(dashboard, /activeByType\.priest/);
  assert.doesNotMatch(dashboard, /activeByType\.classLeader|activeByType\.membership/);
  assert.doesNotMatch(dashboard, /church\.className/);
  assert.doesNotMatch(dashboard, /localStorage|sessionStorage/);
  assert.match(statsService, /listChurchCreationCodes\(\)/);
  assert.match(statsService, /listChurchJoinCodes\(\)/);
  assert.match(statsService, /status === 'active'/);
  assert.match(statsService, /status === 'expired'/);
  assert.match(statsRoute, /requireSuperAdmin/);
  assert.match(statsRoute, /no-store, private/);
});

test('service worker does not cache authenticated documents or development chunks', () => {
  const worker = read('public/sw.js');
  const layout = read('app/layout.tsx');
  const header = read('app/components/AppHeader.tsx');
  const dashboard = read('app/dashboard/page.tsx');

  assert.match(worker, /cache: "no-store"/);
  assert.match(worker, /request\.headers\.has\("RSC"\)/);
  assert.match(worker, /url\.searchParams\.has\("_rsc"\)/);
  assert.match(worker, /url\.pathname\.startsWith\("\/_next\/static\/"\)/);
  assert.match(worker, /if \(IS_PRODUCTION\)/);
  assert.match(worker, /key !== SHELL_CACHE &&[\s\S]*?key !== ASSETS_CACHE/);
  assert.match(worker, /STALE_DEPLOYMENT_ASSET/);
  assert.doesNotMatch(worker, /const PAGES_CACHE/);
  assert.match(layout, /buildId=\{pwaBuildId\}/);
  assert.match(layout, /VERCEL_DEPLOYMENT_ID/);
  assert.doesNotMatch(header, /SeasonalTheme/);
  assert.doesNotMatch(dashboard, /SeasonalTheme/);
});

test('dashboard distinguishes church join codes from church creation codes', () => {
  const dashboard = read('app/super-admin/dashboard/page.tsx');

  assert.match(dashboard, /رموز إنشاء الكنائس/);
  assert.match(dashboard, /رموز الكنائس لكل دور/);
  assert.match(dashboard, /رمز تسجيل للمسؤول/);
  assert.match(dashboard, /رمز تسجيل للأب الكاهن/);
  assert.match(dashboard, /\/api\/super-admin\/church-join-codes/);
  assert.match(dashboard, /church\.purpose/);
  assert.match(dashboard, /لن يؤثر على الحسابات الحالية/);
  assert.doesNotMatch(dashboard, /دعوة قائد فصل|class_leader/);
});

test('registration roles are derived from one centrally resolved code', () => {
  const resolver = read('src/server/platform/registration-codes.ts');
  const registration = read('app/api/auth/register/route.ts');
  const codeLookup = read('app/api/auth/church-code/route.ts');
  const publicProxy = read('app/api/public/[...segments]/route.ts');
  const joinFlow = read('app/join/join-church-flow.tsx');
  const registerPage = read('app/components/auth/RegistrationExperience.tsx');

  assert.match(resolver, /REGISTRATION_ROLE_BY_PURPOSE/);
  assert.match(resolver, /join: 'servant'/);
  assert.match(resolver, /class_leader: 'class_leader'/);
  assert.match(resolver, /admin: 'admin'/);
  assert.match(resolver, /priest: 'priest'/);
  assert.match(resolver, /cc\."revoked" = false/);
  assert.match(resolver, /c\."status" = 'active'/);
  assert.match(codeLookup, /resolveRegistrationCode/);
  assert.match(codeLookup, /no-store/);
  assert.match(publicProxy, /resolveRegistrationCode/);
  assert.match(registration, /resolvedCode\?\.purpose/);
  assert.match(registration, /authorizedRole/);
  assert.match(registration, /resolvedCode\.churchId !== tenant\.churchId/);
  assert.match(registration, /consumeChurchRoleCode/);
  assert.match(registration, /RETIRED_CODE_MESSAGE/);
  assert.doesNotMatch(registration, /consumeChurchJoinCode/);
  assert.doesNotMatch(registration, /body\.role(?:\s|=)/);
  assert.match(joinFlow, /import RegisterPage from "\.\.\/register\/page"/);
  assert.match(joinFlow, /return <RegisterPage \/>/);
  assert.doesNotMatch(joinFlow, /fetch\(["']\/api\/public\/church-code\/lookup/);
  assert.match(registerPage, /ROLE_OPTIONS/);
  assert.match(registerPage, /sessionStorage\.removeItem\("churchJoinCode"\)/);
  assert.doesNotMatch(registerPage, /roleCode/);
  assert.doesNotMatch(registerPage, /setServantRole/);
  assert.match(registerPage, /requestClassLeadership: selectedRole === "class_leader" \|\| undefined/);
  assert.doesNotMatch(registerPage, /servantRole:/);
  assert.match(registerPage, /registration\.role/);
  assert.match(registerPage, /const needsClass = selectedRole === "servant" \|\| selectedRole === "class_leader"/);
  assert.match(registerPage, /const showCodeEntry =\s*\(selectedRole === "admin" \|\| selectedRole === "priest"\) && serviceReady;/);
  assert.doesNotMatch(registerPage, /register\.classLeaderNoCode/);
  assert.doesNotMatch(registerPage, /requiresEmailVerification|verify-email|verificationSent/);
  assert.match(registerPage, /withChurchParam\([\s\S]*"\/dashboard"/);
  assert.match(registration, /signAccessToken\(payload\)/);
  assert.match(registration, /issueRefreshToken\(user\.id\)/);
});

test('class leader invitations are single-use, class-scoped, and manager-only', () => {
  const service = read('src/server/platform/class-leader-invitations.ts');
  const readiness = read('src/server/platform/registration-codes.ts');
  const route = read('app/api/class-leader-invitations/route.ts');
  const migration = read('db/platform/013_class_leader_invitation_codes.sql');

  assert.match(service, /'class_leader'/);
  assert.match(service, /"classId"/);
  assert.match(service, /"className"/);
  assert.match(service, /maxUses/);
  assert.match(service, /"revoked" = true/);
  assert.match(service, /actorType: 'system'/);
  assert.doesNotMatch(service, /console\.(log|info|warn)\([^)]*code/i);
  assert.match(route, /requireSameOrigin/);
  assert.match(route, /canManageMembership/);
  assert.match(route, /revokeClassLeaderInvitation/);
  assert.match(route, /getClassLeaderInvitationCode/);
  assert.match(route, /codeId/);
  assert.match(route, /no-store, private/);
  assert.match(readiness, /classScopeCheck/);
  assert.match(migration, /class_leader/);
});

test('recoverable church-creation codes retain a hash and use authenticated encryption', () => {
  const migration = read('db/platform/015_recoverable_church_creation_codes.sql');
  const crypto = read('src/server/super-admin/code-crypto.ts');
  const service = read('src/server/super-admin/codes.ts');
  const route = read('app/api/super-admin/codes/[id]/route.ts');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS "encryptedCode"/);
  assert.match(migration, /legacy rows remain NULL/i);
  assert.match(crypto, /createCipheriv\('aes-256-gcm'/);
  assert.match(crypto, /setAAD/);
  assert.match(crypto, /hkdfSync/);
  assert.match(service, /"codeHash", "encryptedCode"/);
  assert.match(service, /safeEqual\(hashCreationCode\(code\), row\.codeHash\)/);
  assert.match(route, /requireSuperAdmin/);
  assert.match(route, /no-store, private/);
  assert.doesNotMatch(route, /console\.error\([^\n]*code\s*[,)]/i);
});

test('super admin code notifications never carry the code itself', () => {
  const service = read('src/server/platform/super-admin-notifications.ts');
  const route = read('app/api/super-admin/notifications/route.ts');
  const dashboard = read('app/super-admin/dashboard/page.tsx');

  assert.match(service, /notifySuperAdminMembershipCodeGenerated/);
  assert.match(service, /ON CONFLICT \("dedupeKey"\) DO NOTHING/);
  assert.doesNotMatch(service, /input\.code\b|code:\s*input/);
  assert.match(route, /requireSuperAdmin/);
  assert.match(route, /no-store, private/);
  assert.match(dashboard, /\/api\/super-admin\/notifications/);
});

