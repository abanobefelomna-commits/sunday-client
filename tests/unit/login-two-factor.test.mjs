import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('login never requests or validates an email OTP', () => {
  const route = read('app/api/auth/login/route.ts');
  assert.doesNotMatch(route, /LOGIN_TWO_FACTOR_ENABLED|isLoginTwoFactorRequired|issueLoginCode|verifyLoginCode|requiresTwoFactor|body\.code/);
  assert.match(route, /verifyPassword\(user\.password, password\)/);
  assert.match(route, /if \(!user\.isActive\)/);
  assert.match(route, /signAccessToken\(payload\)/);
  assert.match(route, /issueRefreshToken\(user\.id\)/);

  const api = read('app/lib/api.ts');
  const login = api.slice(api.indexOf('export async function loginUser'), api.indexOf('export interface RegistrationResult'));
  assert.doesNotMatch(login, /TwoFactor|code\?: string|requiresTwoFactor/);
  assert.match(login, /setStoredUser\(/);
  assert.doesNotMatch(read('app/login/page.tsx'), /TwoFactor|one-time-code|emailVerificationUnavailable/);
});

test('the legacy two-factor setting cannot alter sign-in and docs describe that policy', () => {
  const docs = read('ENVIRONMENT_VARIABLES.md');
  const deployment = read('DEPLOYMENT_GUIDE.md');
  const route = read('app/api/auth/login/route.ts');

  assert.doesNotMatch(route, /LOGIN_TWO_FACTOR_ENABLED/);
  assert.match(docs, /LOGIN_TWO_FACTOR_ENABLED` does not add an email OTP step to login/);
  assert.match(deployment, /No email OTP is used for login/);
});

test('session cookies, refresh rotation, and tenant binding are unchanged', () => {
  const auth = read('src/server/auth.ts');
  const refresh = read('app/api/auth/refresh/route.ts');
  const middleware = read('src/server/middleware.ts');

  assert.match(auth, /httpOnly: true/);
  assert.match(auth, /sameSite: 'strict'/);
  assert.match(auth, /secure: process\.env\.NODE_ENV === 'production'/);
  assert.match(auth, /REFRESH_TTL_DAYS/);
  assert.match(auth, /JWT_EXPIRES_SECONDS/);
  assert.match(auth, /revokeAllUserRefreshTokens\(reused\.userId\)/);
  assert.match(refresh, /verifyAndRotateRefreshToken/);
  assert.match(refresh, /refreshCookie\(/);
  assert.match(middleware, /user\.tid !== tenant\.churchId/);
});

test('password recovery keeps its separate email OTP flow', () => {
  const reset = read('app/api/auth/reset-password/route.ts');
  const forgot = read('app/api/auth/forgot-password/route.ts');

  assert.match(forgot, /createOtp\(user\.id, 'password_reset'\)/);
  assert.match(forgot, /sendOtpEmail\(user\.email, code\)/);
  assert.match(reset, /verifyOtp\(user\.id, String\(code\), 'password_reset'\)/);
  assert.doesNotMatch(reset, /LOGIN_TWO_FACTOR_ENABLED|login_2fa/);
});

test('class leadership approval remains manager-controlled without mailbox gating', () => {
  const register = read('app/api/auth/register/route.ts');
  const managerRoute = read('app/api/class-leader-requests/route.ts');

  assert.match(register, /INSERT INTO "class_leadership_requests"/);
  assert.match(managerRoute, /action === 'approve'/);
  assert.match(managerRoute, /u\."role" = 'servant' AND u\."isActive" = true/);
  assert.doesNotMatch(managerRoute, /emailVerified/);
});

test('retired Firebase session exchange cannot mint application sessions', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'app/api/auth/firebase')), false);
  assert.equal(existsSync(resolve(process.cwd(), 'src/server/firebase/verify.ts')), false);
  assert.equal(existsSync(resolve(process.cwd(), 'src/server/firebase/first-link.ts')), false);

  const login = read('app/api/auth/login/route.ts');
  const api = read('app/lib/api.ts');
  assert.doesNotMatch(login, /firebase|Firebase/i);
  assert.doesNotMatch(api, /isFirebaseAuthEnabled|signInWithFirebaseEmail/);
});
