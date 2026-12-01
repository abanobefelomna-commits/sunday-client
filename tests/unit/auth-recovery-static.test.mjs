import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * After the first-link hardening replaces the local password with an
 * unusable hash, the real owner must still be able to recover the account
 * through the emailed OTP flow, without any manual database intervention.
 */

test('password reset proves email ownership with the OTP before changing the password', () => {
  const route = read('app/api/auth/reset-password/route.ts');

  assert.match(route, /verifyOtp\(user\.id, String\(code\), 'password_reset'\)/);
  assert.match(route, /hashPassword\(newPassword\)/);
  assert.match(
    route,
    /UPDATE "users" SET "password" = \$1, "emailVerified" = true, "updatedAt" = now\(\)/,
  );
  // The password change and session revocation land together in the tenant DB.
  assert.match(route, /await transaction\(\[/);
  assert.match(
    route,
    /UPDATE "refresh_tokens" SET "revokedAt" = now\(\)[\s\S]*WHERE "userId" = \$1 AND "churchId" = \$2/,
  );
  // The reset path does not depend on the old password at all.
  assert.doesNotMatch(route, /verifyPassword|oldPassword/);
});

test('recovery requests resolve the selected church and still let the host win', () => {
  const forgot = read('app/api/auth/forgot-password/route.ts');
  const reset = read('app/api/auth/reset-password/route.ts');

  for (const [name, route] of [
    ['forgot-password', forgot],
    ['reset-password', reset],
  ]) {
    assert.match(route, /withResolvedTenant\(req, explicitSlug,/, `${name} must resolve the tenant`);
    assert.match(route, /typeof body\.church === 'string'/, `${name} must accept church`);
    assert.match(route, /body\.churchSlug/, `${name} must accept churchSlug`);
    assert.doesNotMatch(route, /from '@\/src\/server\/tenant\/route';[\s\S]*\bwithTenant\b/, name);
  }

  // Host beats body: a contradictory slug is rejected by the resolver, not
  // silently swapped.
  assert.match(read('src/server/tenant/resolve.ts'), /explicitSlug !== resolvedFromHost\.slug/);
  assert.match(read('src/server/tenant/resolve.ts'), /code: 'TENANT_MISMATCH'/);
});

test('forgot-password sends the code to the account email and stays enumeration-safe', () => {
  const route = read('app/api/auth/forgot-password/route.ts');

  assert.match(route, /createOtp\(user\.id, 'password_reset'\)/);
  assert.match(route, /sendOtpEmail\(user\.email, code\)/);
  assert.match(route, /"isActive" = true LIMIT 1/);
  // Same message whether or not the account exists.
  assert.match(route, /إذا كان الحساب مسجلًا، فسيصلك كود استعادة كلمة المرور/);
});

test('the recovery screens carry the church from request to reset', () => {
  const forgot = read('app/forgot-password/page.tsx');
  assert.match(forgot, /const church = useChurchContext\(\)/);
  assert.match(forgot, /requestPasswordReset\(normalizedEmail, church\.slug \?\? undefined\)/);
  assert.match(forgot, /withChurchParam\(/);
  assert.match(forgot, /\/reset-password\?email=/);

  const reset = read('app/reset-password/page.tsx');
  assert.match(reset, /const church = useChurchContext\(\)/);
  assert.match(reset, /\.\.\.\(church\.slug \? \{ church: church\.slug \} : \{\}\)/);
  assert.match(reset, /requestPasswordReset\(email\.trim\(\)\.toLowerCase\(\), church\.slug \?\? undefined\)/);
  assert.match(reset, /withChurchParam\("\/login", church\.slug\)/);

  const verify = read('app/verify-email/page.tsx');
  assert.match(verify, /const church = useChurchContext\(\)/);
  assert.match(verify, /verifyEmail\(normalizedEmail, code, church\.slug \?\? undefined\)/);
  assert.match(verify, /resendVerificationEmail\(normalizedEmail, church\.slug \?\? undefined\)/);
});

test('a hardened account has no other password sign-in path', () => {
  const login = read('app/api/auth/login/route.ts');
  const change = read('app/api/users/[id]/password/route.ts');

  // The only unauthenticated password check is the login route.
  assert.match(login, /verifyPassword\(user\.password, password\)/);
  assert.match(login, /return unauthorized\('بيانات الدخول غير صحيحة'\)/);

  // Changing a password requires the current one, which a poisoned hash rejects.
  assert.match(change, /if \(auth\.sub !== id\)/);
  assert.match(change, /verifyPassword\(user\.password, oldPassword\)/);
  assert.match(change, /revokeAllUserRefreshTokens\(id\)/);

  // Resetting requires the emailed OTP; it never compares the old password.
  const reset = read('app/api/auth/reset-password/route.ts');
  assert.match(reset, /verifyOtp\(/);
  assert.doesNotMatch(reset, /verifyPassword|oldPassword/);
});

test('hardening only runs for the first link and only after a user was resolved', () => {
  const route = read('app/api/auth/firebase/session/route.ts');
  const call = route.indexOf('secureFirstFirebaseLink(');
  const guard = route.lastIndexOf('if (!linkedUserId)', call);
  const isActive = route.indexOf('if (!user.isActive)');
  const issue = route.indexOf('issueRefreshToken(user.id)');

  assert.ok(guard > -1 && guard < call, 'call is guarded by !linkedUserId');
  assert.ok(isActive < guard, 'inactive accounts are rejected before hardening');
  assert.ok(call < issue, 'hardening runs before a token is minted');

  // A failed transaction returns before any token is issued.
  const failure = route.indexOf('return serverError(\'حدث خطأ أثناء تسجيل الدخول\')');
  assert.ok(failure > call && failure < issue);

  // The module itself never talks to the database or mints tokens.
  const firstLink = read('src/server/firebase/first-link.ts');
  assert.doesNotMatch(firstLink, /issueRefreshToken|signAccessToken|revokeAllUserRefreshTokens\(/);
});
