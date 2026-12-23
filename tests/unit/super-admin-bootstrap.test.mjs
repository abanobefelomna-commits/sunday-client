import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as argon2 from 'argon2';

import {
  checkSuperAdminBootstrapSecret,
  getSuperAdminBootstrapSecret,
  readSuperAdminSeedPasswordHash,
} from '../../src/server/super-admin/bootstrap.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const MANAGED_KEYS = ['SUPER_ADMIN_BOOTSTRAP_SECRET', 'SUPER_ADMIN_PASSWORD_HASH'];
const LONG_SECRET = 'b'.repeat(48);

let saved = {};

test.beforeEach(() => {
  saved = Object.fromEntries(MANAGED_KEYS.map((key) => [key, process.env[key]]));
  for (const key of MANAGED_KEYS) delete process.env[key];
});

test.afterEach(() => {
  for (const key of MANAGED_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

test('setup is disabled when no bootstrap secret is configured', () => {
  assert.equal(getSuperAdminBootstrapSecret(), null);
  assert.equal(checkSuperAdminBootstrapSecret('anything'), 'not_configured');
  assert.equal(checkSuperAdminBootstrapSecret(undefined), 'not_configured');
});

test('a short bootstrap secret is treated as not configured', () => {
  process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = 'too-short';
  assert.equal(getSuperAdminBootstrapSecret(), null);
  assert.equal(checkSuperAdminBootstrapSecret('too-short'), 'not_configured');
});

test('only the exact bootstrap secret is accepted', () => {
  process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = LONG_SECRET;

  assert.equal(checkSuperAdminBootstrapSecret(LONG_SECRET), 'ok');
  assert.equal(checkSuperAdminBootstrapSecret(`  ${LONG_SECRET}  `), 'ok');
  assert.equal(checkSuperAdminBootstrapSecret(LONG_SECRET.slice(0, -1)), 'invalid');
  assert.equal(checkSuperAdminBootstrapSecret(`${LONG_SECRET}x`), 'invalid');
  assert.equal(checkSuperAdminBootstrapSecret(''), 'invalid');
  assert.equal(checkSuperAdminBootstrapSecret(null), 'invalid');
  assert.equal(checkSuperAdminBootstrapSecret(12345), 'invalid');
  assert.equal(checkSuperAdminBootstrapSecret({ toString: () => LONG_SECRET }), 'invalid');
  assert.equal(checkSuperAdminBootstrapSecret('x'.repeat(5000)), 'invalid');
});

test('the seed password hash accepts raw and base64 Argon2id hashes only', async () => {
  assert.deepEqual(readSuperAdminSeedPasswordHash(), { state: 'absent' });

  const hash = await argon2.hash('Example-Password-2026', { type: argon2.argon2id });

  process.env.SUPER_ADMIN_PASSWORD_HASH = hash;
  assert.deepEqual(readSuperAdminSeedPasswordHash(), { state: 'valid', hash });

  process.env.SUPER_ADMIN_PASSWORD_HASH = `b64:${Buffer.from(hash, 'utf8').toString('base64')}`;
  assert.deepEqual(readSuperAdminSeedPasswordHash(), { state: 'valid', hash });
  assert.equal(await argon2.verify(hash, 'Example-Password-2026'), true);

  // A plaintext password, another algorithm, or garbage must never be accepted.
  for (const bad of [
    'Example-Password-2026',
    '$2b$12$abcdefghijklmnopqrstuuabcdefghijklmnopqrstuvwxyz012345',
    `b64:${Buffer.from('plain-text', 'utf8').toString('base64')}`,
    'b64:%%%',
    '$argon2id$',
  ]) {
    process.env.SUPER_ADMIN_PASSWORD_HASH = bad;
    assert.deepEqual(readSuperAdminSeedPasswordHash(), { state: 'invalid' }, bad);
  }
});

test('the setup route requires the bootstrap secret before creating anything and never signs in', () => {
  const route = read('app/api/super-admin/setup/route.ts');

  const secretCheck = route.indexOf('checkSuperAdminBootstrapSecret(body.bootstrapSecret)');
  const createFromHash = route.indexOf('await setupSuperAdminFromHash(');
  const createFromPassword = route.indexOf('await setupSuperAdmin(');
  assert.ok(secretCheck > -1, 'setup must verify the bootstrap secret');
  assert.ok(createFromHash > secretCheck, 'account creation must come after the secret check');
  assert.ok(createFromPassword > secretCheck, 'account creation must come after the secret check');

  assert.match(route, /SETUP_DISABLED/);
  assert.match(route, /INVALID_BOOTSTRAP_SECRET/);
  assert.match(route, /SETUP_ALREADY_COMPLETED/);
  assert.match(route, /requireSameOrigin\(req\)/);
  assert.match(route, /checkSuperAdminAttemptLimit\('setup'/);
  assert.match(route, /recordSuperAdminFailedAttempt\('setup'/);
  assert.doesNotMatch(route, /issueSuperAdminSession|cookies\.set/, 'setup must not create a session');
});

test('setup status never exposes secret values and the repo ships no real secrets', () => {
  const status = read('app/api/super-admin/status/route.ts');
  assert.doesNotMatch(status, /bootstrapSecret\s*[:=]|hash\s*:/);
  assert.match(status, /setupAvailable/);

  const example = read('.env.example');
  assert.match(example, /^SUPER_ADMIN_BOOTSTRAP_SECRET=$/m);
  assert.match(example, /^SUPER_ADMIN_PASSWORD_HASH=$/m);

  const bootstrapPage = read('app/super-admin/bootstrap/bootstrap-form.tsx');
  assert.doesNotMatch(bootstrapPage, /localStorage|sessionStorage/);
  assert.doesNotMatch(bootstrapPage, /process\.env/);
});

test('the password hashing helper never prints or stores the plaintext password', () => {
  const script = read('scripts/hash-super-admin-password.mjs');
  assert.match(script, /argon2\.argon2id/);
  assert.match(script, /terminal: true/);
  assert.doesNotMatch(script, /console\.\w+\(\s*(password|confirmation)\b/);
  assert.doesNotMatch(script, /\$\{(password|confirmation)\}/);
  assert.doesNotMatch(script, /writeFile|appendFile/);
});
