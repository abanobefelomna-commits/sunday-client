import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * The church is a server-resolved tenant, not a piece of client state. Every
 * auth request must carry the selected church, and the browser must be able to
 * learn the church it is already bound to from the httpOnly tenant cookie.
 */

test('loginUser goes straight to the Next.js credential endpoint', () => {
  const api = read('app/lib/api.ts');
  assert.match(api, /const base = endpoint\.startsWith\('\/api\/auth\/'\) \? '' : API_BASE/);
  assert.match(api, /fetch\('\/api\/auth\/refresh'/);
  const start = api.indexOf('export async function loginUser');
  assert.ok(start > -1, 'loginUser must exist');
  const body = api.slice(start, api.indexOf('export interface RegistrationResult', start));

  assert.doesNotMatch(body, /Firebase|firebase|isFirebaseAuthEnabled/);
  assert.doesNotMatch(body, /\/api\/auth\/firebase\/session/);
  assert.match(body, /'\/api\/auth\/login'/);
  assert.match(body, /\.\.\.\(church \? \{ church \} : \{\}\)/);
  assert.match(body, /\.\.\.\(churchCode\?\.trim\(\) \? \{ churchCode: churchCode\.trim\(\) \} : \{\}\)/);
  assert.match(body, /setStoredUser\(/);
  assert.match(body, /church: data\.church/);
});

test('registration carries the selected church and never creates a Firebase account', () => {
  const api = read('app/lib/api.ts');
  const start = api.indexOf('export async function registerUser');
  assert.ok(start > -1, 'registerUser must exist');
  const body = api.slice(start, api.indexOf('export async function getCurrentUser', start));

  assert.match(body, /churchSlug\?: string/);
  assert.match(body, /churchCode\?: string/);
  assert.match(body, /body: JSON\.stringify\(payload\)/);
  assert.doesNotMatch(body, /idToken|createFirebaseAccount|Firebase/);
});

test('registration screen preserves the church returned by the server', () => {
  const page = read('app/register/page.tsx');
  assert.match(page, /const church = useChurchContext\(\)/);
  assert.match(page, /<ChurchContextBar context=\{church\} \/>/);
  assert.match(page, /ChooseChurchCard/);
  assert.match(page, /churchCode: hasTypedCode \? churchCode\.trim\(\) : undefined/);
  assert.match(page, /churchSlug: churchSlug \|\| requestedChurchSlug \|\| church\.slug \|\| undefined/);
  assert.match(page, /result\.church\?\.slug \|\| church\.slug/);
});

test('login screen exposes the resolved church context', () => {
  const page = read('app/login/page.tsx');
  assert.match(page, /const church = useChurchContext\(\)/);
  assert.match(page, /<ChurchContextBar context=\{church\} \/>/);
  assert.match(page, /loginUser\(/);
  assert.match(page, /withChurchParam\(["']\/register["']/);
});

test('the host/cookie church endpoint exists and exposes only public identity', () => {
  const route = read('app/api/public/church-context/route.ts');

  assert.match(route, /resolveTenantRequest\(request\)/);
  assert.match(route, /slug: resolution\.tenant\.slug/);
  assert.match(route, /name: resolution\.tenant\.name/);
  assert.match(route, /Cache-Control': 'no-store'/);
  assert.doesNotMatch(route, /connectionString|encryptedUrl|databaseName|password/i);
});

test('super-admin root routes through the protected dashboard entry', () => {
  assert.match(read('app/super-admin/page.tsx'), /redirect\("\/super-admin\/dashboard"\)/);
  assert.match(read('proxy.ts'), /pathname === "\/super-admin\/dashboard"/);
});

test('legacy verification links redirect to login', () => {
  const page = read('app/verify-email/page.tsx');

  assert.match(page, /redirect\("\/login"\)/);
  assert.doesNotMatch(page, /verifyEmail|resendVerificationEmail/);
});

test('tenant error codes are translated instead of leaking English text', () => {
  const api = read('app/lib/api.ts');
  assert.match(api, /TENANT_REQUIRED:/);
  assert.match(api, /TENANT_NOT_FOUND:/);
  assert.match(api, /TENANT_MISMATCH:/);
  assert.match(api, /PLATFORM_UNAVAILABLE:/);
});

test('stored identity cache normalizes login refresh envelopes', () => {
  const api = read('app/lib/api.ts');
  const start = api.indexOf('export function getStoredUser');
  assert.ok(start > -1, 'getStoredUser must exist');
  const body = api.slice(start, api.indexOf('export function setStoredUser', start));
  assert.match(body, /parsed\.user && typeof parsed\.user === 'object'/);
  assert.match(body, /church: parsed\.church/);
});
