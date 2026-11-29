import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const loginPage = read('app/login/page.tsx');
const registerPage = read('app/register/page.tsx');
const forgotPage = read('app/forgot-password/page.tsx');
const resetPage = read('app/reset-password/page.tsx');
const verifyPage = read('app/verify-email/page.tsx');
const joinFlow = read('app/join/join-church-flow.tsx');
const api = read('app/lib/api.ts');
const forgotRoute = read('app/api/auth/forgot-password/route.ts');
const resetRoute = read('app/api/auth/reset-password/route.ts');
const verifyRoute = read('app/api/auth/verify-email/route.ts');
const resolver = read('src/server/tenant/resolve.ts');

test('login resolves the church from the URL and sends it with the credentials', () => {
  assert.match(loginPage, /useChurchContext\(\)/);
  assert.match(loginPage, /<ChurchContextBar context=\{church\} \/>/);
  assert.match(loginPage, /loginUser\(\s*identifier\.trim\(\),\s*password,\s*churchCode,\s*church\.slug \?\? undefined,?\s*\)/);
});

test('login links carry the church and a missing church shows the picker card', () => {
  assert.match(loginPage, /withChurchParam\("\/forgot-password", church\.slug\)/);
  assert.match(loginPage, /withChurchParam\("\/register", church\.slug\)/);
  assert.match(loginPage, /church\.state === "none" && <ChooseChurchCard \/>/);
  // The church code field remains available for accounts in another church.
  assert.match(loginPage, /t\("login\.churchCode"\)/);
});

test('registration submits the church slug resolved from the link', () => {
  assert.match(registerPage, /useChurchContext\(\)/);
  assert.match(registerPage, /<ChurchContextBar context=\{church\} \/>/);
  assert.match(
    registerPage,
    /churchSlug: churchSlug \|\| requestedChurchSlug \|\| church\.slug \|\| undefined/,
  );
  assert.match(registerPage, /withChurchParam\(\s*"\/login",/);
});

test('password reset keeps the church across both steps', () => {
  assert.match(forgotPage, /requestPasswordReset\(normalizedEmail, church\.slug \?\? undefined\)/);
  assert.match(forgotPage, /withChurchParam\(\s*`\/reset-password\?email=/);
  assert.match(resetPage, /church: church\.slug \?\? undefined/);
  assert.match(resetPage, /requestPasswordReset\(email\.trim\(\)\.toLowerCase\(\), church\.slug \?\? undefined\)/);
  assert.match(resetPage, /withChurchParam\("\/login", church\.slug\)/);
});

test('email verification keeps the church', () => {
  assert.match(verifyPage, /verifyEmail\(normalizedEmail, code, church\.slug \?\? undefined\)/);
  assert.match(verifyPage, /resendVerificationEmail\(normalizedEmail, church\.slug \?\? undefined\)/);
  assert.match(verifyPage, /withChurchParam\("\/login", church\.slug\)/);
});

test('the join flow sends an existing member to login inside the same church', () => {
  assert.match(joinFlow, /withChurchParam\("\/login", church\.slug\)/);
});

test('the API client sends the church and translates tenant errors', () => {
  assert.match(api, /const church = churchSlug\?\.trim\(\)\.toLowerCase\(\) \|\| undefined;/);
  assert.match(api, /\.\.\.\(church \? \{ church \} : \{\}\),/);
  assert.match(api, /TENANT_REQUIRED: "اختر كنيستك للمتابعة\."/);
  assert.match(api, /TENANT_NOT_FOUND: "هذه الكنيسة غير مسجّلة أو غير مفعّلة\."/);
  assert.match(api, /\(code && TENANT_ERROR_MESSAGES\[code\]\)/);
});

test('forgot/reset routes resolve the tenant from the submitted church', () => {
  for (const route of [forgotRoute, resetRoute]) {
    assert.match(route, /withResolvedTenant\(req, explicitSlug/);
    assert.match(route, /body\.church/);
  }
  assert.match(verifyRoute, /withResolvedTenant\(req, explicitSlug/);
  assert.match(verifyRoute, /body\.church/);
});

test('an explicit church always beats a stale tenant cookie', () => {
  const cookieBlock = resolver.indexOf("readCookie(request, 'tenant_slug')");
  const explicitBlock = resolver.indexOf('if (explicitSlug) {');
  const defaultBlock = resolver.indexOf('const allowDefault');
  assert.ok(cookieBlock > 0 && explicitBlock > cookieBlock && defaultBlock > explicitBlock);
  assert.match(resolver, /if \(tenant && \(!explicitSlug \|\| explicitSlug === tenant\.slug\)\)/);
  assert.match(resolver, /code: 'TENANT_REQUIRED'/);
  assert.match(resolver, /code: 'TENANT_NOT_FOUND'/);
});

test('the tenant hint cookie is short-lived and httpOnly', () => {
  assert.match(resolver, /httpOnly: true/);
  assert.match(resolver, /maxAge: 60 \* 60 \* 24 \* 30/);
  assert.doesNotMatch(resolver, /maxAge: 60 \* 60 \* 24 \* 365/);
});
