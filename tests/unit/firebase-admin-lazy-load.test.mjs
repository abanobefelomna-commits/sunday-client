import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * `firebase-admin/auth` pulls in `jwks-rsa`, whose CommonJS `require()` of the
 * ESM-only `jose` build fails inside the deployed server runtime
 * (ERR_REQUIRE_ESM). When the Admin SDK is imported statically, every route
 * that merely mentions it fails to start, even though no Admin credentials are
 * configured and the SDK is only needed for push/App Check.
 *
 * These checks keep the SDK loaded only behind a configuration check.
 */

test('credential detection never pulls in the Admin SDK', () => {
  const config = read('src/server/firebase/admin-config.ts');

  assert.match(config, /export function isFirebaseAdminConfigured/);
  assert.match(config, /FIREBASE_SERVICE_ACCOUNT_JSON/);
  assert.doesNotMatch(config, /from "firebase-admin|require\("firebase-admin|import\("firebase-admin/);
});

test('no Firebase token verifier remains in the server auth path', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'src/server/firebase/verify.ts')), false);

  for (const path of [
    'src/server/firebase/admin.ts',
    'src/server/push/runtime.ts',
    'src/server/push/app-check.ts',
  ]) {
    assert.doesNotMatch(read(path), /verifyIdToken|getFirebaseAdminAuth/);
  }
  assert.doesNotMatch(read('src/server/firebase/admin.ts'), /firebase-admin\/auth|\bgetAuth\(/);
});

test('push delivery loads the Admin SDK lazily and only when configured', () => {
  const runtime = read('src/server/push/runtime.ts');

  assert.match(runtime, /from '\.\.\/firebase\/admin-config'/);
  assert.match(runtime, /await import\('\.\.\/firebase\/admin'\)/);
  assert.doesNotMatch(runtime, /import \{[^}]*\} from '\.\.\/firebase\/admin'/);
  assert.match(runtime, /export async function pushDeps\(\): Promise<PushDeps>/);

  const appCheck = read('src/server/push/app-check.ts');
  assert.match(appCheck, /await import\('\.\.\/firebase\/admin'\)/);
  assert.doesNotMatch(appCheck, /import \{[^}]*\} from '\.\.\/firebase\/admin'/);
});

test('every push caller awaits the lazily built dependencies', () => {
  for (const path of [
    'app/api/push/test/route.ts',
    'app/api/cron/weekly-reminder/route.ts',
    'app/api/news/route.ts',
    'src/server/class-problems.ts',
  ]) {
    const source = read(path);
    const calls = source.match(/(?:runtime\.)?pushDeps\(\)/g) ?? [];
    const awaited = source.match(/await (?:runtime\.)?pushDeps\(\)/g) ?? [];
    assert.ok(awaited.length > 0, `${path} must await pushDeps()`);
    assert.equal(calls.length, awaited.length, `${path} must not pass a pending promise`);
  }
});
