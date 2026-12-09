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
  assert.match(service, /requireMigration\(readiness\.migration008Applied, '008'\)/);
  assert.match(service, /cc\."maxUses"/);
});

test('dashboard reveals and copies each authorized full code and uses server statistics', () => {
  const dashboard = read('app/super-admin/dashboard/page.tsx');
  const statsService = read('src/server/super-admin/dashboard-stats.ts');
  const statsRoute = read('app/api/super-admin/dashboard-stats/route.ts');

  assert.match(dashboard, /fetch\("\/api\/super-admin\/dashboard-stats", \{ cache: "no-store" \}\)/);
  assert.match(dashboard, /getFullChurchCode\(codeId\)/);
  assert.match(dashboard, /handleCopyChurchCode/);
  assert.match(dashboard, /handleRevealChurchCode/);
  assert.match(dashboard, /handleRotateJoinCode/);
  assert.match(dashboard, /Hash only/);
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
  assert.match(worker, /key !== SHELL_CACHE && key !== ASSETS_CACHE/);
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
  assert.match(dashboard, /لن يؤثر ذلك على الحسابات الحالية/);
});

test('join and role codes are checked centrally and privileged roles have no grade assignment', () => {
  const registration = read('app/api/auth/register/route.ts');
  const codeLookup = read('app/api/auth/church-code/route.ts');
  const publicProxy = read('app/api/public/[...segments]/route.ts');
  const joinFlow = read('app/join/join-church-flow.tsx');
  const registerPage = read('app/register/page.tsx');

  assert.match(codeLookup, /cc\."revoked" = false/);
  assert.match(codeLookup, /cc\."purpose" = 'join'/);
  assert.match(codeLookup, /c\."status" = 'active'/);
  assert.match(publicProxy, /c\."slug" = \$2/);
  assert.match(registration, /explicitSlug !== codeRow\.slug/);
  assert.match(registration, /VALUES \(uuid_generate_v4\(\), \$1, \$2, false, true, \$3, \$4, \$5, \$6, \$7::users_grades_enum\[\]/);
  assert.match(registration, /accountRole = 'admin'/);
  assert.match(registration, /accountRole = 'priest'/);
  assert.match(registration, /isPrivileged \|\| openJoin \|\| classLeaderRequest \? \[\]/);
  assert.match(registration, /"purpose" = \$2/);
  assert.doesNotMatch(registration, /body\.role(?:\s|=)/);
  assert.match(joinFlow, /\/register\?church=/);
  assert.match(joinFlow, /sessionStorage\.setItem\("churchJoinCode"/);
  assert.match(joinFlow, /router\.push\(`\/register\?church=/);
  assert.doesNotMatch(joinFlow, /join-requests/);
  assert.doesNotMatch(joinFlow, /register\?church=[^`]*code=/);
  assert.match(registerPage, /sessionStorage\.removeItem\("churchJoinCode"\)/);
  assert.match(registerPage, /churchSlug: churchSlug \|\| requestedChurchSlug/);
  // While verification is paused the server mints a session and the page
  // enters the app; when verification is active it still routes to the
  // verification screen first.
  assert.match(registerPage, /if \(result\.requiresEmailVerification\)/);
  assert.match(registerPage, /\/verify-email\?email=/);
  const verificationBranch = registerPage.indexOf('if (result.requiresEmailVerification)');
  const dashboardRedirect = registerPage.indexOf('router.push("/dashboard")');
  assert.ok(
    verificationBranch > -1 && dashboardRedirect > verificationBranch,
    'the dashboard redirect must stay after the verification branch',
  );
});

