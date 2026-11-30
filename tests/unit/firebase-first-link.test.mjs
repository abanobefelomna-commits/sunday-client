import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { secureFirstFirebaseLink } from '../../src/server/firebase/first-link.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const input = {
  userId: 'user-1',
  churchId: 'church-1',
  localEmailVerified: false,
  firebaseEmailVerified: true,
};

function recordingDeps() {
  const calls = { transaction: [], hashPassword: [], randomSecret: 0 };
  const deps = {
    transaction: async (statements) => {
      calls.transaction.push(statements);
      return statements.map(() => []);
    },
    hashPassword: async (plain) => {
      calls.hashPassword.push(plain);
      return `$argon2id$hashed(${plain})`;
    },
    randomSecret: () => {
      calls.randomSecret += 1;
      return `random-secret-${calls.randomSecret}`;
    },
  };
  return { deps, calls };
}

test('(a) first link with an unverified local email revokes sessions and poisons the password', async () => {
  const { deps, calls } = recordingDeps();

  const result = await secureFirstFirebaseLink(input, deps);

  assert.deepEqual(result, { neutralized: true });
  assert.equal(calls.randomSecret, 1);
  assert.equal(calls.hashPassword.length, 1);
  assert.match(calls.hashPassword[0], /^random-secret-1$/);

  assert.equal(calls.transaction.length, 1);
  const statements = calls.transaction[0];
  // revoke every refresh token for this user in this church
  assert.match(statements[0].text, /UPDATE "refresh_tokens" SET "revokedAt" = now\(\)/);
  assert.match(statements[0].text, /"userId" = \$1 AND "churchId" = \$2/);
  assert.deepEqual(statements[0].params, ['user-1', 'church-1']);
  // replace the password with the hash of the random secret, never the secret
  assert.match(statements[1].text, /UPDATE "users" SET "password" = \$2/);
  assert.deepEqual(statements[1].params, ['user-1', '$argon2id$hashed(random-secret-1)']);
  assert.notEqual(statements[1].params[1], 'random-secret-1');
  // verified state is recorded in the same transaction
  assert.match(statements[2].text, /SET "emailVerified" = true/);
  assert.deepEqual(statements[2].params, ['user-1']);
});

test('(b) a verified local email is never touched', async () => {
  const { deps, calls } = recordingDeps();

  const result = await secureFirstFirebaseLink(
    { ...input, localEmailVerified: true },
    deps,
  );

  assert.deepEqual(result, { neutralized: false });
  assert.equal(calls.transaction.length, 0);
  assert.equal(calls.hashPassword.length, 0);
  assert.equal(calls.randomSecret, 0);
});

test('an unverified Firebase token adds no verification and cannot erase state', async () => {
  const { deps, calls } = recordingDeps();

  const result = await secureFirstFirebaseLink(
    { ...input, firebaseEmailVerified: false },
    deps,
  );

  assert.equal(result.neutralized, true);
  const statements = calls.transaction[0];
  assert.equal(statements.length, 2);
  assert.doesNotMatch(JSON.stringify(statements), /"emailVerified" = true/);
});

test('a failing transaction rejects instead of reporting success', async () => {
  const { deps } = recordingDeps();
  deps.transaction = async () => {
    throw new Error('db down');
  };

  await assert.rejects(() => secureFirstFirebaseLink(input, deps), /db down/);
});

test('(c) the session route only hardens the first link for that Firebase UID', () => {
  const route = read('app/api/auth/firebase/session/route.ts');
  const call = route.indexOf('secureFirstFirebaseLink(');
  assert.ok(call > -1, 'secureFirstFirebaseLink must be called');

  const guard = route.lastIndexOf('if (!linkedUserId)', call);
  assert.ok(guard > -1, 'hardening must be guarded by !linkedUserId');
  assert.ok(guard < call);
  assert.doesNotMatch(
    route.slice(guard, call),
    /\} else if|\}\s*else\s*\{/,
    'the guard must wrap the hardening call directly',
  );
});

test('(d) unverified Firebase emails are never used to find or link an account', () => {
  const route = read('app/api/auth/firebase/session/route.ts');

  assert.match(route, /else if \(firebaseUser\.email && firebaseUser\.emailVerified\)/);
  // linking only runs after a user row was resolved via the verified branch.
  const branch = route.indexOf('firebaseUser.email && firebaseUser.emailVerified');
  const link = route.indexOf('linkFirebaseUser(user.id, firebaseUser.uid)');
  assert.ok(branch > -1 && link > branch);
  assert.match(route, /if \(!linkedUserId\) await linkFirebaseUser/);
});

test('(e) hardening and link failures return a generic error without leaking details', () => {
  const route = read('app/api/auth/firebase/session/route.ts');

  const hardening = route.indexOf('first-link hardening failed');
  assert.ok(hardening > -1);
  const hardeningBlock = route.slice(hardening, hardening + 700);
  assert.match(hardeningBlock, /error instanceof Error \? error\.name : 'UnknownError'/);
  assert.match(hardeningBlock, /return serverError\('حدث خطأ أثناء تسجيل الدخول'\)/);
  assert.doesNotMatch(hardeningBlock, /error\.message/);
  assert.doesNotMatch(hardeningBlock, /\$\{error\}/);

  // A failed transaction must abort before any token is minted.
  assert.ok(hardening < route.indexOf('issueRefreshToken(user.id)'));

  const linkCatch = route.indexOf('[firebase-session] identity link skipped');
  assert.ok(linkCatch > -1);
  assert.match(route.slice(linkCatch, linkCatch + 260), /error\.message/);
  // The response path itself stays the generic server error.
  assert.match(route, /serverError\('حدث خطأ أثناء تسجيل الدخول'\)/);
});

test('verified email lookup is deterministic and backed by a unique index', () => {
  const route = read('app/api/auth/firebase/session/route.ts');
  const migration = read('db/tenant/003_tenant_auth.sql');

  assert.match(route, /WHERE lower\("email"\) = \$1/);
  assert.match(route, /ORDER BY "createdAt" ASC, "id" ASC LIMIT 2/);
  assert.match(route, /if \(matches\.length > 1\)/);
  assert.match(route, /ambiguous email match refused/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_email_ci" ON "users" \(lower\("email"\)\)/);
});

test('the hardening module keeps the password hash shape owned by auth.ts', () => {
  const firstLink = read('src/server/firebase/first-link.ts');
  // No direct hashing or database access: both are injected by the route.
  assert.doesNotMatch(firstLink, /from ['"]argon2['"]/);
  assert.doesNotMatch(firstLink, /from ['"].*\/db['"]/);
  assert.match(firstLink, /"password" = \$2/);
});
