import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { phonesMatch } from '../../src/server/phone-verification.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

test('phone matching accepts the stored national format and rejects other numbers', () => {
  assert.equal(phonesMatch('01012345678', '+201012345678'), true);
  assert.equal(phonesMatch('201012345678', '+201012345678'), true);
  assert.equal(phonesMatch('+20 101 234 5678', '201012345678'), true);
  assert.equal(phonesMatch('00201012345678', '+201012345678'), true);

  assert.equal(phonesMatch('01012345678', '+201099999999'), false);
  assert.equal(phonesMatch('01012345678', '+15551234567'), false);
  assert.equal(phonesMatch('', '+201012345678'), false);
  assert.equal(phonesMatch('01012345678', null), false);
});

test('phone verification state is stored additively in the tenant schema', () => {
  const migration = read('db/tenant/013_phone_verification.sql');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS "phoneVerified" boolean NOT NULL DEFAULT false/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "phoneVerifiedAt" timestamptz/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "phoneFirebaseUid" varchar\(128\)/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_phoneFirebaseUid"/);
  assert.match(migration, /INSERT INTO "tenant_migrations"/);
});

test('the phone endpoint proves ownership without granting access', () => {
  const route = read('app/api/auth/phone/verify/route.ts');

  assert.match(route, /export const POST = withTenant\(POSTHandler\)/);
  assert.match(route, /const auth = await getAuthUser\(req\)/);
  assert.match(route, /firebaseUser\.signInProvider !== 'phone'/);
  assert.match(route, /markPhoneVerified\(\{/);
  assert.match(route, /userId: auth\.sub/);

  // No session, no cookies, no email verification, no password write.
  assert.doesNotMatch(route, /signAccessToken|issueRefreshToken|refreshCookie|sessionCookie|applyTenantCookie/);
  assert.doesNotMatch(route, /emailVerified/);
  assert.doesNotMatch(route, /"password"/);

  // Stays dark until Firebase identity is switched on.
  assert.match(route, /isFirebaseAuthEnabled\(\)/);
});

test('a verified phone credential cannot be replayed across accounts', () => {
  const helper = read('src/server/phone-verification.ts');

  assert.match(helper, /"phoneFirebaseUid" = COALESCE\("phoneFirebaseUid", \$2\)/);
  assert.match(helper, /WHERE "id" = \$1 AND "phone" = \$3/);
  assert.match(helper, /phonesMatch\(row\.phone, input\.verifiedE164\)\) return 'mismatch'/);
});

test('class leadership is claimed only after the email or phone is verified', () => {
  const register = read('app/api/auth/register/route.ts');
  const verifyEmail = read('app/api/auth/verify-email/route.ts');
  const phoneRoute = read('app/api/auth/phone/verify/route.ts');
  const claim = read('src/server/class-leader.ts');

  assert.doesNotMatch(register, /claimClassLeadership\(/);

  const activate = verifyEmail.indexOf('"emailVerified" = true');
  const atVerify = verifyEmail.indexOf('claimPendingClassLeadership(activatedUser.id)');
  assert.ok(activate > -1 && atVerify > activate, 'email verification must claim after activation');

  assert.match(phoneRoute, /claimPendingClassLeadership\(auth\.sub\)/);

  assert.match(claim, /user\.servantRole !== 'class_leader'/);
  assert.match(claim, /candidates\.length !== 1/);
  assert.match(claim, /candidates\[0\]\.leadServantId/);
  assert.match(claim, /return claimClassLeadership\(servant\.id, candidates\[0\]\.id\)/);
});
test('every proof-of-mailbox path claims the pending leadership, once', () => {
  const claim = read('src/server/class-leader.ts');

  // A later sign-in must never hand the same servant a second class.
  assert.match(claim, /const alreadyLeading = await queryOne/);
  assert.match(claim, /if \(alreadyLeading\) return false/);

  const reset = read('app/api/auth/reset-password/route.ts');
  assert.match(reset, /claimPendingClassLeadership\(user\.id\)/);

  const login = read('app/api/auth/login/route.ts');
  assert.match(login, /claimPendingClassLeadership\(user\.id\)/);

  const firebaseSession = read('app/api/auth/firebase/session/route.ts');
  assert.match(firebaseSession, /if \(mailboxProven\) \{/);
  assert.match(firebaseSession, /claimPendingClassLeadership\(user\.id\)/);
});

