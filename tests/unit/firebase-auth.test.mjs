import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * Firebase is an auxiliary transport (web push and App Check), never a
 * credential provider. These checks keep the remaining configuration honest
 * and make sure the retired Authentication entry points cannot come back by
 * accident.
 */

test('Firebase web config is pinned to the existing project and auth is retired', () => {
  const config = read('src/lib/firebase/config.ts');

  assert.match(config, /FIREBASE_PROJECT_ID = "sunday-school-5e9b2"/);
  assert.match(config, /projectMismatch/);
  assert.doesNotMatch(config, /isFirebaseAuthEnabled|NEXT_PUBLIC_FIREBASE_AUTH_ENABLED/);
  assert.doesNotMatch(config, /private_key|PRIVATE_KEY|serviceAccount/i);

  for (const path of [
    'app/api/auth/firebase',
    'src/lib/firebase/auth.ts',
    'src/server/firebase/verify.ts',
    'src/server/firebase/identities.ts',
    'src/server/firebase/first-link.ts',
  ]) {
    assert.equal(existsSync(resolve(process.cwd(), path)), false, `${path} must stay retired`);
  }
});

test('Firebase Admin SDK stays server-only and never initialises Firestore', () => {
  const admin = read('src/server/firebase/admin.ts');

  assert.match(admin, /FIREBASE_SERVICE_ACCOUNT_JSON/);
  assert.match(admin, /typeof window !== "undefined"/);
  assert.doesNotMatch(admin, /firebase-admin\/firestore|getFirestore/);
  assert.doesNotMatch(admin, /firebase-admin\/auth|getAuth\(/);
  assert.doesNotMatch(read('src/lib/firebase/client.ts'), /firebase-admin/);
});

test('the tenant database stays authoritative for users, including legacy UID metadata', () => {
  const migration = read('db/tenant/012_firebase_identity.sql');
  const register = read('app/api/auth/register/route.ts');

  // The column is kept as inert historical metadata; no auth path reads it.
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "firebaseUid"/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_firebaseUid"/);
  assert.match(migration, /012_firebase_identity/);
  assert.doesNotMatch(register, /firebaseUid|firebaseUser|idToken/);
});

test('registration always stores an Argon2id hash of the user password', () => {
  const route = read('app/api/auth/register/route.ts');

  assert.match(route, /const hashedPassword = await hashPassword\(password\)/);
  assert.match(route, /validatePasswordStrength\(password\)/);
  assert.match(route, /emailVerified", "isActive"/);
  assert.doesNotMatch(route, /randomBytes\(32\)/);
  assert.doesNotMatch(route, /verifyFirebaseIdToken/);
});
