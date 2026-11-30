import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * Regression guard for the semantic conflict between `main` and the church
 * context branch:
 *   - main kept the optional Firebase sign-in, but had no church slug.
 *   - the church branch carried the slug, but dropped the Firebase path.
 * Both behaviours must coexist from now on.
 */

test('loginUser keeps the optional Firebase path and still sends the church slug', () => {
  const api = read('app/lib/api.ts');
  const start = api.indexOf('export async function loginUser');
  assert.ok(start > -1, 'loginUser must exist');
  const body = api.slice(start, api.indexOf('export interface RegistrationResult', start));

  // Firebase stays optional and is used for email credentials only.
  assert.match(body, /if \(isEmail && isFirebaseAuthEnabled\(\)\)/);
  assert.match(body, /signInWithFirebaseEmail/);
  assert.match(body, /\/api\/auth\/firebase\/session/);
  assert.match(body, /await signOutFirebase\(\)/);

  // Both the Firebase exchange and the Postgres login carry the church.
  assert.match(body, /idToken/);
  assert.match(body, /\.\.\.\(church \? \{ church \} : \{\}\)/);
  assert.match(body, /\.\.\.\(churchCode\?\.trim\(\) \? \{ churchCode: churchCode\.trim\(\) \} : \{\}\)/);

  // Postgres fallback stays reachable when Firebase is missing or down.
  assert.match(body, /'\/api\/auth\/login'/);
  assert.match(body, /setStoredAuth\(data\.accessToken, data\.user\)/);
});

test('registration carries the selected church through both account paths', () => {
  const api = read('app/lib/api.ts');
  const start = api.indexOf('export async function registerUser');
  assert.ok(start > -1, 'registerUser must exist');
  const body = api.slice(start, api.indexOf('export async function verifyEmail', start));

  assert.match(body, /churchSlug\?: string/);
  assert.match(body, /churchCode\?: string/);
  assert.match(body, /body: JSON\.stringify\(\{ \.\.\.rest, idToken \}\)/);
  assert.match(body, /body: JSON\.stringify\(payload\)/);
  assert.match(body, /churchSlug: payload\.churchSlug/);
  assert.match(body, /churchCode: payload\.churchCode/);

  const page = read('app/register/page.tsx');
  assert.match(page, /const church = useChurchContext\(\)/);
  assert.match(page, /<ChurchContextBar context=\{church\} \/>/);
  assert.match(page, /churchCode: churchCode\.trim\(\) \|\| undefined/);
  assert.match(
    page,
    /churchSlug: churchSlug \|\| requestedChurchSlug \|\| church\.slug \|\| undefined/,
  );
});

test('login screen exposes the resolved church context', () => {
  const page = read('app/login/page.tsx');
  assert.match(page, /const church = useChurchContext\(\)/);
  assert.match(page, /<ChurchContextBar context=\{church\} \/>/);
  assert.match(page, /loginUser\(/);
  assert.match(page, /withChurchParam\(["']\/register["']/);
});

test('tenant error codes are translated instead of leaking English text', () => {
  const api = read('app/lib/api.ts');
  assert.match(api, /TENANT_REQUIRED:/);
  assert.match(api, /TENANT_NOT_FOUND:/);
  assert.match(api, /TENANT_MISMATCH:/);
  assert.match(api, /PLATFORM_UNAVAILABLE:/);
});
