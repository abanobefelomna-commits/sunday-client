import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * A password is only the first factor: a session exists only after the account
 * proves it can read its mailbox. Phone sign-in is not used anywhere.
 */

test('login mints a session only after the emailed code', () => {
  const route = read('app/api/auth/login/route.ts');

  assert.match(route, /isLoginTwoFactorRequired/);
  assert.match(route, /issueLoginCode\(user\.id, user\.email\)/);
  assert.match(route, /verifyLoginCode\(user\.id, code\)/);
  assert.match(route, /requiresTwoFactor: true/);
  assert.match(route, /error: 'two_factor_invalid'/);
  assert.match(route, /typeof body\.code === 'string'/);

  const gate = route.indexOf('verifyLoginCode(user.id, code)');
  const token = route.indexOf('signAccessToken(payload)');
  assert.ok(gate > -1 && token > -1 && gate < token, 'the code must be checked before tokens');

  const challenge = route.slice(
    route.indexOf('requiresTwoFactor: true'),
    route.indexOf('const validation = await verifyLoginCode'),
  );
  assert.doesNotMatch(challenge, /signAccessToken|issueRefreshToken|refreshCookie|sessionCookie/);
});

test('the factor is an explicit opt-in so login stays direct even after Resend is re-enabled', () => {
  const source = read('src/server/login-two-factor.ts');
  assert.match(source, /LOGIN_2FA_PURPOSE = 'login_2fa'/);
  assert.match(
    source,
    /process\.env\.LOGIN_TWO_FACTOR_ENABLED === 'true' && isEmailDeliveryActive\(\)/,
  );
  assert.match(source, /verifyOtp\(userId, code, LOGIN_2FA_PURPOSE\)/);

  const email = read('src/server/email.ts');
  assert.match(email, /'password_reset' \| 'email_verification' \| 'login_2fa'/);
  assert.match(email, /login_2fa: \{/);

  const docs = read('ENVIRONMENT_VARIABLES.md');
  assert.match(docs, /requiresTwoFactor/);
  assert.match(docs, /SESSION_INVALID_BEFORE/);
});

test('the login UI signs in directly without a 2FA code step', () => {
  const api = read('app/lib/api.ts');
  const start = api.indexOf('export async function loginUser');
  const guard = api.indexOf('isTwoFactorChallenge(data)', start);
  const store = api.indexOf('setStoredUser', start);
  assert.ok(guard > -1 && store > -1 && guard < store, 'the guard must run before storing tokens');

  const page = read('app/login/page.tsx');
  assert.doesNotMatch(page, /step === "code"/);
  assert.doesNotMatch(page, /autoComplete="one-time-code"/);
  assert.doesNotMatch(page, /ChooseChurchCard/);
});

test('sessions stay seamless and can be cut off by deployment', () => {
  const auth = read('src/server/auth.ts');
  assert.match(auth, /httpOnly: true/);
  assert.match(auth, /sameSite: 'strict'/);
  assert.match(auth, /secure: process\.env\.NODE_ENV === 'production'/);
  assert.match(auth, /REFRESH_TTL_DAYS/);
  assert.match(auth, /JWT_EXPIRES_SECONDS/);
  assert.match(auth, /ACCESS_COOKIE = 'ss_access_token'/);
  assert.match(auth, /export function accessCookieOptions/);
  assert.match(auth, /revokeAllUserRefreshTokens\(reused\.userId\)/);
  assert.match(auth, /SESSION_INVALID_BEFORE/);
  assert.match(auth, /AND "createdAt" >= \$3/);

  const refresh = read('app/api/auth/refresh/route.ts');
  assert.match(refresh, /verifyAndRotateRefreshToken/);
  assert.match(refresh, /refreshCookie\(/);
  assert.match(refresh, /accessCookie\(accessToken\)/);
  assert.doesNotMatch(refresh, /accessToken,/);
});

test('phone verification is gone and nothing depends on it', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'app/api/auth/phone')), false);
  assert.equal(existsSync(resolve(process.cwd(), 'src/server/phone-verification.ts')), false);
  assert.equal(existsSync(resolve(process.cwd(), 'db/tenant/013_phone_verification.sql')), false);

  const files = [
    'app/api/auth/login/route.ts',
    'app/api/auth/register/route.ts',
    'app/api/auth/verify-email/route.ts',
    'app/api/auth/reset-password/route.ts',
    'src/server/class-leader.ts',
    'app/lib/api.ts',
    'ENVIRONMENT_VARIABLES.md',
  ];
  for (const file of files) {
    const text = read(file);
    assert.doesNotMatch(text, /phoneVerified|phoneFirebaseUid|\/api\/auth\/phone|signInWithPhoneNumber|PhoneAuthProvider/);
  }
});

test('class leadership is claimed only after email verification', () => {
  const verifyEmail = read('app/api/auth/verify-email/route.ts');
  assert.match(verifyEmail, /await claimPendingClassLeadership\(activatedUser\.id\)/);

  const login = read('app/api/auth/login/route.ts');
  const verificationGate = login.indexOf('emailVerificationAllowsSignIn');
  const leadershipClaim = login.indexOf('claimPendingClassLeadership(user.id)');
  assert.ok(verificationGate > -1 && leadershipClaim > verificationGate);

  const register = read('app/api/auth/register/route.ts');
  assert.match(register, /requiresEmailVerification: true/);
  assert.doesNotMatch(register, /claimPendingClassLeadership|requiresEmailVerification:\s*false|signAccessToken\(/);
});
