import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

function sourceFiles(directory) {
  return readdirSync(resolve(process.cwd(), directory), { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [path] : [];
    });
}

test('email verification never gates sign-in, even when delivery is configured', async () => {
  const names = ['EMAIL_DELIVERY_ENABLED', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  try {
    const { emailVerificationAllowsSignIn } = await import('../../src/server/email-verification.ts');
    const { isEmailDeliveryActive } = await import('../../src/server/email.ts');

    delete process.env.EMAIL_DELIVERY_ENABLED;
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: false }), true);
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: true }), true);

    process.env.EMAIL_DELIVERY_ENABLED = 'true';
    process.env.RESEND_API_KEY = 'unit-test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.test';
    assert.equal(isEmailDeliveryActive(), true);
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: false }), true);
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: true }), true);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test('login rejects invalid passwords and inactive accounts before minting a session', () => {
  const route = read('app/api/auth/login/route.ts');
  const passwordCheck = route.indexOf('verifyPassword(user.password, password)');
  const passwordRefusal = route.indexOf('if (!isValid)');
  const inactiveRefusal = route.indexOf('if (!user.isActive)');
  const token = route.indexOf('signAccessToken(payload)');

  assert.ok(passwordCheck > -1 && passwordRefusal > passwordCheck);
  assert.match(route, /if \(!isValid\) \{\s*(?:await applyProgressiveLoginDelay\([^)]*\);\s*)?return unauthorized\('بيانات الدخول غير صحيحة'\)/);
  assert.ok(inactiveRefusal > passwordRefusal && token > inactiveRefusal);
  assert.match(route, /emailVerificationAllowsSignIn\(\{\s*emailVerified: user\.emailVerified/);
  assert.doesNotMatch(route, /EMAIL_NOT_VERIFIED|EMAIL_DELIVERY_UNAVAILABLE|isLoginTwoFactorRequired|issueLoginCode|verifyLoginCode/);
  assert.match(route, /role: user\.role/);
  assert.match(route, /tid: tenant\.churchId/);
  assert.doesNotMatch(route, /UPDATE "users"[\s\S]*"emailVerified"\s*=\s*true/);
});

test('the password verifier accepts the matching password and rejects a mismatch', async () => {
  const { hashPassword, verifyPassword } = await import('../../src/server/auth.ts');
  const hash = await hashPassword('CorrectPassword123');

  assert.equal(await verifyPassword(hash, 'CorrectPassword123'), true);
  assert.equal(await verifyPassword(hash, 'WrongPassword123'), false);
});

test('registration keeps email unverified while issuing the normal tenant session', () => {
  const route = read('app/api/auth/register/route.ts');

  assert.match(route, /VALUES \(uuid_generate_v4\(\), \$1, \$2, false, true/);
  assert.match(route, /const authorizedRole = resolvedCode\?\.role \?\? 'servant'/);
  assert.match(route, /'{}'::users_grades_enum\[\]/);
  assert.match(route, /getAccessContext\(payload\)/);
  assert.match(route, /signAccessToken\(payload\)/);
  assert.match(route, /issueRefreshToken\(user\.id\)/);
  assert.match(route, /accessCookie\(accessToken\)/);
  assert.match(route, /refreshCookie\(/);
  assert.match(route, /sessionCookie\(/);
  assert.doesNotMatch(route, /issueEmailVerificationCode|EMAIL_NOT_VERIFIED|EMAIL_DELIVERY_UNAVAILABLE|requiresEmailVerification|UPDATE "users"[\s\S]*"emailVerified"\s*=\s*true/);

  const page = read('app/components/auth/RegistrationExperience.tsx');
  assert.doesNotMatch(page, /verify-email|requiresEmailVerification|verificationSent|emailDeliveryUnavailable/);
  assert.match(page, /const needsClass = selectedRole === "servant" \|\| selectedRole === "class_leader"/);
  assert.match(page, /register\.pendingClassNote/);
  assert.match(page, /withChurchParam\([\s\S]*"\/dashboard"/);
  assert.doesNotMatch(read('app/lib/app-i18n.ts'), /"register\.subtitle": [^\n]*verify|["']verify\./i);
});

test('legacy verification links go to login and no auth source exposes verification gates', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'app/api/auth/verify-email/route.ts')), false);
  assert.match(read('app/verify-email/page.tsx'), /redirect\("\/login"\)/);

  for (const directory of ['app', 'src']) {
    for (const path of sourceFiles(directory)) {
      const source = read(path);
      assert.doesNotMatch(source, /EMAIL_NOT_VERIFIED/, path);
      assert.doesNotMatch(source, /\/verify-email(?:[/?'"`]|$)/, path);
    }
  }
});

test('forgot-password and password reset keep their existing email OTP behavior', () => {
  const forgot = read('app/api/auth/forgot-password/route.ts');
  const reset = read('app/api/auth/reset-password/route.ts');

  assert.match(forgot, /createOtp\(user\.id, 'password_reset'\)/);
  assert.match(forgot, /sendOtpEmail\(user\.email, code\)/);
  assert.match(reset, /verifyOtp\(user\.id, String\(code\), 'password_reset'\)/);
  assert.match(reset, /hashPassword\(newPassword\)/);
  assert.match(reset, /await transaction\(\[/);
  assert.match(reset, /UPDATE "refresh_tokens" SET "revokedAt" = now\(\)/);
});

test('tenant selection, role permissions, and secure session cookies remain enforced', () => {
  const login = read('app/api/auth/login/route.ts');
  const register = read('app/api/auth/register/route.ts');
  const middleware = read('src/server/middleware.ts');
  const auth = read('src/server/auth.ts');
  const loginPage = read('app/login/page.tsx');

  assert.match(login, /findActiveMembershipsByIdentifier\(identifier\)/);
  assert.match(login, /AMBIGUOUS_CHURCH_MEMBERSHIP/);
  assert.match(login, /withResolvedTenant\(req, explicitSlug/);
  assert.match(register, /upsertUserMembership\(/);
  assert.match(middleware, /user\.tid !== tenant\.churchId/);
  assert.match(middleware, /!account\.isActive \|\| !emailVerificationAllowsSignIn/);
  assert.match(auth, /httpOnly: true/);
  assert.match(auth, /sameSite: 'strict'/);
  assert.match(auth, /secure: process\.env\.NODE_ENV === 'production'/);
  assert.match(loginPage, /ChooseChurchCard/);
  assert.match(read('app/lib/api.ts'), /TENANT_REQUIRED:/);
});
