import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('Firebase web config is pinned to the existing project and opt-in', () => {
  const config = read('src/lib/firebase/config.ts');

  assert.match(config, /FIREBASE_PROJECT_ID = "sunday-school-5e9b2"/);
  assert.match(config, /NEXT_PUBLIC_FIREBASE_AUTH_ENABLED/);
  assert.match(config, /projectMismatch/);
  assert.doesNotMatch(config, /private_key|PRIVATE_KEY|serviceAccount/i);
});

test('Firebase Admin SDK stays server-only and never initialises Firestore', () => {
  const admin = read('src/server/firebase/admin.ts');

  assert.match(admin, /FIREBASE_SERVICE_ACCOUNT_JSON/);
  assert.match(admin, /typeof window !== "undefined"/);
  assert.doesNotMatch(admin, /firebase-admin\/firestore|getFirestore/);
  assert.doesNotMatch(read('src/lib/firebase/client.ts'), /firebase-admin/);
});

test('Firebase identity link lives in the tenant database, not Firestore', () => {
  const identities = read('src/server/firebase/identities.ts');
  const migration = read('db/tenant/012_firebase_identity.sql');

  assert.match(identities, /FROM "users" WHERE "firebaseUid" = \$1/);
  assert.doesNotMatch(identities, /firestore|collection\(/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "firebaseUid"/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_firebaseUid"/);
  assert.match(migration, /012_firebase_identity/);
});

test('Firebase cannot exchange an identity for an application login session', () => {
  const api = read('app/lib/api.ts');
  const clientAuth = read('src/lib/firebase/auth.ts');

  assert.equal(existsSync(resolve(process.cwd(), 'app/api/auth/firebase/session/route.ts')), false);
  assert.doesNotMatch(api, /firebase\/session|signInWithFirebaseEmail/);
  assert.doesNotMatch(clientAuth, /signInWithEmailAndPassword|signInWithFirebaseEmail/);
});

test('registration keeps the Postgres password and treats Firebase as optional identity', () => {
  const route = read('app/api/auth/register/route.ts');
  const api = read('app/lib/api.ts');

  assert.match(route, /"firebaseUid"/);
  assert.match(route, /firebaseUser\?\.uid \?\? null/);
  assert.match(route, /hashPassword\(password\)/);
  assert.doesNotMatch(route, /randomBytes\(32\)/);
  assert.match(route, /validatePasswordStrength\(password\)/);
  assert.match(route, /requiresEmailVerification: !user\.emailVerified/);
  assert.match(route, /normalizeEmail\(firebaseUser\.email\) !== email/);
  const login = api.slice(
    api.indexOf('export async function loginUser'),
    api.indexOf('export interface RegistrationResult'),
  );
  assert.match(login, /\/api\/auth\/login/);
  assert.doesNotMatch(login, /signInWithFirebaseEmail|firebase\/session/);
  assert.doesNotMatch(route, /syncFirebaseAccess/);
});

test('email verification is sent by Firebase and trusted only from the token', () => {
  const clientAuth = read('src/lib/firebase/auth.ts');
  const api = read('app/lib/api.ts');
  const verification = read('app/api/auth/verify-email/route.ts');

  assert.match(clientAuth, /sendEmailVerification/);
  assert.match(clientAuth, /if \(user\.emailVerified\) return false/);
  assert.match(api, /sendFirebaseEmailVerification\(payload\.churchSlug\)/);
  assert.match(api, /using the OTP and signed-link email flow/);
  assert.match(api, /await discardFirebaseAccount\(\)/);
  assert.match(api, /signOutFirebase/);
  assert.match(verification, /verifyFirebaseIdToken/);
  assert.match(verification, /firebaseUser\.emailVerified/);
});

test('Firebase password reset is tenant-bound and updates the Postgres password', () => {
  const reset = read('app/api/auth/reset-password/route.ts');
  const state = read('src/server/firebase/password-reset.ts');
  const emails = read('src/server/firebase/auth-emails.ts');

  assert.match(reset, /verifyFirebasePasswordResetState/);
  assert.match(reset, /firebasePasswordResetStateHash/);
  assert.match(reset, /"password" = \$4/);
  assert.match(reset, /"churchId" = \$5/);
  assert.match(state, /TOKEN_AUDIENCE/);
  assert.match(state, /expectedChurchId/);
  assert.match(emails, /postFirebaseAuth\('signInWithPassword'/);
  assert.match(emails, /postFirebaseAuth\('resetPassword'/);
});
