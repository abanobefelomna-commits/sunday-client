import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * Email verification proves mailbox ownership when delivery is enabled. While
 * delivery is paused, an existing active account can still authenticate with
 * its password; this must never mark the address as verified.
 */

test('registration keeps mailbox verification required when email delivery is unavailable', () => {
  const route = read('app/api/auth/register/route.ts');

  assert.match(route, /issueEmailVerificationCode\(user\.id, user\.email, \{/);
  assert.match(route, /churchSlug: tenant\.slug/);
  assert.match(route, /requiresEmailVerification: true/);
  assert.doesNotMatch(route, /requiresEmailVerification:\s*false|signAccessToken|issueRefreshToken|accessCookie/);
  assert.match(route, /EMAIL_DELIVERY_UNAVAILABLE/);
  assert.match(route, /verificationEmailSent: sent/);
  assert.doesNotMatch(route, /isEmailVerificationRequired/);
  const statusRoute = read('app/api/auth/email-delivery-status/route.ts');
  assert.match(statusRoute, /await connection\(\)/);
  assert.match(statusRoute, /isEmailDeliveryActive\(\)/);
  assert.match(statusRoute, /Cache-Control': 'no-store'/);
  assert.doesNotMatch(statusRoute, /RESEND_API_KEY|RESEND_FROM_EMAIL|sendOtpEmail/);
  assert.match(read('app/lib/api.ts'), /getEmailDeliveryStatus/);
  assert.doesNotMatch(read('app/forgot-password/page.tsx'), /NEXT_PUBLIC_PASSWORD_RESET_ENABLED/);
  assert.doesNotMatch(read('app/reset-password/page.tsx'), /NEXT_PUBLIC_PASSWORD_RESET_ENABLED/);
  assert.match(read('app/api/auth/verify-email/route.ts'), /if \(!isEmailDeliveryActive\(\)\)[\s\S]*EMAIL_DELIVERY_UNAVAILABLE/);
  assert.match(read('app/api/auth/forgot-password/route.ts'), /if \(!isEmailDeliveryActive\(\)\)[\s\S]*EMAIL_DELIVERY_UNAVAILABLE/);
  assert.match(read('app/api/auth/reset-password/route.ts'), /if \(!isEmailDeliveryActive\(\)\)[\s\S]*EMAIL_DELIVERY_UNAVAILABLE/);
});

test('login checks password and account activity before applying email verification', () => {
  const route = read('app/api/auth/login/route.ts');

  assert.match(route, /import \{ emailVerificationAllowsSignIn \}/);
  assert.match(route, /"emailVerified"/);
  assert.match(route, /emailVerified: user\.emailVerified/);
  assert.match(route, /error: 'email_not_verified'/);

  const passwordCheck = route.indexOf('verifyPassword(user.password, password)');
  const passwordRefusal = route.indexOf('if (!isValid)');
  const activityRefusal = route.indexOf('if (!user.isActive)');
  const verificationGate = route.indexOf('emailVerificationAllowsSignIn({');
  const token = route.indexOf('signAccessToken(payload)');
  assert.ok(passwordCheck > -1 && passwordRefusal > passwordCheck);
  assert.match(route, /if \(!isValid\) \{\s*return unauthorized\(/);
  assert.ok(activityRefusal > passwordRefusal && verificationGate > activityRefusal);
  assert.ok(token > verificationGate);
  assert.match(route, /role: user\.role/);
  assert.match(route, /tid: tenant\.churchId/);
  assert.doesNotMatch(route, /UPDATE "users"[\s\S]*"emailVerified"\s*=\s*true/);
});

test('unverified accounts can sign in only while email delivery is paused', async () => {
  const names = ['EMAIL_DELIVERY_ENABLED', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  try {
    delete process.env.EMAIL_DELIVERY_ENABLED;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    const { emailVerificationAllowsSignIn } = await import('../../src/server/email-verification.ts');

    assert.equal(emailVerificationAllowsSignIn({ emailVerified: false }), true);
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: true }), true);

    process.env.EMAIL_DELIVERY_ENABLED = 'true';
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: false }), false);
    assert.equal(emailVerificationAllowsSignIn({ emailVerified: true }), true);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test('verification links are random, hashed, expiring and single-use', () => {
  const core = read('src/server/otp-core.ts');
  const otp = read('src/server/otp.ts');

  // 256 bits from the CSPRNG, never the raw value in the database.
  assert.match(core, /randomBytes\(OTP_TOKEN_BYTES\)\.toString\('base64url'\)/);
  assert.match(core, /OTP_TOKEN_BYTES = 32/);
  assert.match(otp, /INSERT INTO "otp_codes"[\s\S]*hashOtp\(token\)/);
  assert.doesNotMatch(otp, /VALUES[^;]*\[\s*userId[^;]*,\s*token\s*\]/);

  // Consumption is one atomic statement guarded by expiry, attempts and the
  // consumed flag, and every failure returns the same generic message.
  assert.match(otp, /UPDATE "otp_codes" AS o[\s\S]*"consumedAt" = CASE/);
  assert.match(otp, /c\."expiresAt" > now\(\)/);
  assert.match(otp, /o\."consumedAt" IS NOT NULL/);
  assert.match(otp, /WHERE "codeHash" = \$1 AND "purpose" = \$2 AND "consumedAt" IS NULL/);

  const route = read('app/api/auth/verify-email/route.ts');
  assert.match(route, /consumeEmailVerificationLink\(token\)/);
  assert.match(route, /if \(!consumed\.valid \|\| !consumed\.userId\)/);
  assert.match(route, /INVALID_LINK_MESSAGE/);

  // Verification updates the existing row; it never creates a user or a
  // second membership.
  assert.doesNotMatch(route, /INSERT INTO "users"/);
});

test('the verification email carries a link that names the church', () => {
  const policy = read('src/server/email-verification.ts');
  const email = read('src/server/email.ts');

  assert.match(policy, /createEmailVerificationLink\(userId\)/);
  assert.match(policy, /url\.searchParams\.set\('church', churchSlug\)/);
  assert.match(policy, /sendVerificationEmail\(email, code, link\)/);
  assert.match(email, /sendVerificationEmail\([\s\S]*link\?: string/);
  assert.match(email, /href="\$\{safeLink\}"/);
});

test('verification link completion keeps the church and mints the session server-side', () => {
  const route = read('app/api/auth/verify-email/route.ts');

  assert.match(route, /withResolvedTenant\(req, explicitSlug/);
  assert.match(route, /UPDATE "users"[\s\S]*"emailVerified" = true[\s\S]*"isActive" = true/);
  assert.match(route, /issueVerifiedSession\(activatedUser, tenant\)/);
  assert.match(route, /applyTenantCookie\(res, tenant\.slug\)/);
  assert.match(route, /church: \{ id: tenant\.churchId, slug: tenant\.slug, name: tenant\.name \}/);

  // The token path acts before the email/code form is required.
  const tokenBranch = route.indexOf('if (token)');
  const emailRequired = route.indexOf('if (!email)');
  assert.ok(tokenBranch > -1 && emailRequired > tokenBranch);
});

test('email delivery configuration controls verification consistently across sessions', () => {
  const policy = read('src/server/email-verification.ts');
  const login = read('app/api/auth/login/route.ts');

  assert.match(read('src/server/email.ts'), /export function isEmailDeliveryConfigured/);
  assert.match(read('src/server/email.ts'), /export function isEmailDeliveryActive/);
  assert.match(policy, /return input\.emailVerified \|\| !isEmailDeliveryActive\(\)/);
  assert.match(read('src/server/email.ts'), /if \(!isEmailDeliveryActive\(\) \|\| !apiKey \|\| !from\)[\s\S]*return false/);
  assert.match(login, /emailVerificationAllowsSignIn\(\{/);
  assert.match(read('app/api/auth/refresh/route.ts'), /emailVerificationAllowsSignIn/);
  assert.match(read('src/server/middleware.ts'), /emailVerificationAllowsSignIn/);
});

test('the login page signs in directly without email verification or church selection', () => {
  const loginPage = read('app/login/page.tsx');
  assert.doesNotMatch(loginPage, /ChooseChurchCard/);
  assert.doesNotMatch(loginPage, /churchCode/);
  assert.doesNotMatch(loginPage, /email_not_verified/);

  const registerPage = read('app/register/page.tsx');
  assert.match(registerPage, /result\.requiresEmailVerification/);
  assert.match(registerPage, /register\.verificationSent/);

  const i18n = read('app/lib/app-i18n.ts');
  assert.match(i18n, /"register\.verificationSent"/);
});

test('password reset proves the mailbox and revokes sessions atomically', () => {
  const route = read('app/api/auth/reset-password/route.ts');

  // emailVerified is set only after the emailed one-time code was verified.
  assert.match(route, /verifyOtp\(user\.id, String\(code\), 'password_reset'\)/);
  const verify = route.indexOf("verifyOtp(user.id");
  const mark = route.indexOf('"emailVerified" = true');
  assert.ok(verify > -1 && mark > -1 && verify < mark, 'the OTP must be verified first');

  // The password change and the revocation share one transaction, scoped to
  // the resolved church.
  assert.match(route, /await transaction\(\[/);
  assert.match(route, /UPDATE "refresh_tokens" SET "revokedAt" = now\(\)/);
  assert.match(route, /WHERE "userId" = \$1 AND "churchId" = \$2 AND "revokedAt" IS NULL/);
  assert.match(route, /requireTenantContext\(\)/);

  // Untrusted body fields are narrowed to strings before hashing.
  assert.match(route, /typeof body\.newPassword === 'string'/);
});

test('member sessions use only server-set HttpOnly cookies', () => {
  const auth = read('src/server/auth.ts');
  const middleware = read('src/server/middleware.ts');
  const client = read('app/lib/api.ts');

  assert.match(auth, /ACCESS_COOKIE = 'ss_access_token'/);
  assert.match(auth, /httpOnly: true/);
  assert.match(auth, /sameSite: 'strict'/);
  assert.match(auth, /secure: process\.env\.NODE_ENV === 'production'/);
  assert.match(middleware, /readCookie\(req\.headers\.get\('cookie'\), ACCESS_COOKIE\)/);
  assert.match(middleware, /user\.tid !== tenant\.churchId/);
  assert.match(middleware, /!account\?\.isActive \|\| !emailVerificationAllowsSignIn/);
  assert.doesNotMatch(client, /localStorage\.setItem\(['"]ss_token['"]/);
  assert.doesNotMatch(client, /Authorization.*Bearer/);

  for (const routePath of [
    'app/api/auth/login/route.ts',
    'app/api/auth/refresh/route.ts',
    'app/api/auth/verify-email/route.ts',
  ]) {
    const route = read(routePath);
    assert.match(route, /accessCookie\(accessToken\)/, `${routePath} must set the HttpOnly access cookie`);
    assert.doesNotMatch(route, /\n\s*accessToken,/, `${routePath} must not return the token in JSON`);
  }
});

test('invalid verification and reset codes do not reveal whether an email exists', () => {
  const verify = read('app/api/auth/verify-email/route.ts');
  const reset = read('app/api/auth/reset-password/route.ts');

  assert.match(verify, /const INVALID_CODE_MESSAGE/);
  assert.match(verify, /if \(!user\) \{\s*return badRequest\(INVALID_CODE_MESSAGE\)/);
  assert.match(verify, /if \(!otpResult\.valid\) \{\s*return badRequest\(INVALID_CODE_MESSAGE\)/);
  assert.match(reset, /const INVALID_RESET_CODE_MESSAGE/);
  assert.match(reset, /if \(!user\) \{\s*return badRequest\(INVALID_RESET_CODE_MESSAGE\)/);
  assert.match(reset, /if \(!otpResult\.valid\) \{\s*return badRequest\(INVALID_RESET_CODE_MESSAGE\)/);
  assert.match(verify, /إذا كان الحساب مسجل.{0,20}بحاجة إلى تأكيد/);
});
