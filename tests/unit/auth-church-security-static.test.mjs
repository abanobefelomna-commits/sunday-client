import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const loginRoute = read('app/api/auth/login/route.ts');
const resetRoute = read('app/api/auth/reset-password/route.ts');
const verifyPage = read('app/verify-email/page.tsx');
const resetPage = read('app/reset-password/page.tsx');
const resolver = read('src/server/tenant/resolve.ts');
const tenantRoute = read('src/server/tenant/route.ts');
const contextRoute = read('app/api/public/church-context/route.ts');
const lookupProxy = read('app/api/public/[...segments]/route.ts');

test('the same email can sign in to two churches independently (one tenant database each)', () => {
  // Login resolves the tenant first and then queries that church's own users
  // table, so the same address is a separate account per church.
  assert.match(loginRoute, /withResolvedTenant\(req, explicitSlug/);
  assert.match(loginRoute, /FROM "users" WHERE lower\("email"\) = \$1 LIMIT 1/);
  // No global/cross-church user lookup or central identity table is involved.
  assert.doesNotMatch(loginRoute, /platformQueryOne/);
  assert.doesNotMatch(loginRoute, /FROM "platform_users"/);
});

test('wrong password and unknown account in this church return the same generic error', () => {
  const generic = "unauthorized('بيانات الدخول غير صحيحة')";
  const occurrences = loginRoute.split(generic).length - 1;
  assert.ok(occurrences >= 2, `expected the generic error for both cases, found ${occurrences}`);
  // The missing-user branch must not reveal that the account exists elsewhere.
  assert.doesNotMatch(loginRoute, /لا يوجد حساب|غير مسجل في هذه الكنيسة/);
});

test('an unknown or inactive church slug fails with a generic 404', () => {
  assert.match(resolver, /code: 'TENANT_NOT_FOUND'/);
  assert.match(resolver, /status: 404/);
  // Only active churches reach the tenant database.
  assert.match(tenantRoute, /if \(resolution\.tenant\.status !== 'active'\) return blockedResponse/);
  assert.match(resolver, /c\."status" <> 'archived'/);
  // The public lookup used by the auth screens answers 404 without details.
  assert.match(lookupProxy, /status: 404/);
});

test('an expired or invalid OTP keeps its Arabic message and the church context', () => {
  assert.match(resetRoute, /otpResult\.message \|\| 'الكود غير صحيح أو انتهت صلاحيته'/);
  assert.match(resetRoute, /'الكود غير صحيح أو انتهت صلاحيته'/);
  // The screens surface the server message and keep the church on resend.
  assert.match(resetPage, /err instanceof Error \? err\.message : t\("reset\.changeFailed"\)/);
  assert.match(resetPage, /requestPasswordReset\(email\.trim\(\)\.toLowerCase\(\), church\.slug \?\? undefined\)/);
  assert.match(verifyPage, /resendVerificationEmail\(normalizedEmail, church\.slug \?\? undefined\)/);
});

test('a manually edited slug only selects a church; it never grants access', () => {
  // The slug is treated as a tenant selector, and the user is still looked up
  // inside that church's database with the submitted credentials.
  assert.match(loginRoute, /let explicitSlug = \(body\.church \|\| body\.churchSlug \|\| ''\)/);
  assert.match(loginRoute, /verifyPassword\(user\.password, password\)/);
  assert.match(loginRoute, /if \(!user\.isActive\)/);
  // A conflicting slug on a church-owned host is rejected outright.
  assert.match(resolver, /code: 'TENANT_MISMATCH'/);
});

test('the host church-context endpoint exposes only the public church identity', () => {
  assert.match(contextRoute, /slug: resolution\.tenant\.slug/);
  assert.match(contextRoute, /name: resolution\.tenant\.name/);
  // Never returns connection strings, database hosts, or settings.
  assert.doesNotMatch(contextRoute, /connectionString|databaseHost|databaseName|encryptedUrl|settings/);
  assert.match(contextRoute, /Cache-Control': 'no-store'/);
});
