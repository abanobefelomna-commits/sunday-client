import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * Email verification is the primary proof that an account owns its mailbox.
 * An account that has not proven it must never receive an application session,
 * otherwise anyone can register an address they do not own and use the account
 * inside the church tenant.
 */

test('registration withholds the session until the email is verified', () => {
  const route = read('app/api/auth/register/route.ts');

  assert.match(route, /isEmailDeliveryConfigured/);
  assert.match(route, /issueEmailVerificationCode\(user\.id, user\.email, \{/);
  assert.match(route, /churchSlug: tenant\.slug/);
  assert.match(route, /requiresEmailVerification: true/);
  assert.doesNotMatch(route, /signAccessToken|issueRefreshToken|accessCookie/);
  assert.match(route, /EMAIL_DELIVERY_UNAVAILABLE/);
});

test('login refuses an unverified account with a structured code', () => {
  const route = read('app/api/auth/login/route.ts');

  assert.match(route, /import \{ emailVerificationAllowsSignIn \}/);
  assert.match(route, /"emailVerified"/);
  assert.match(route, /emailVerified: user\.emailVerified/);
  assert.match(route, /error: 'email_not_verified'/);
  assert.match(route, /status: 403/);

  // The refusal must happen before the session is minted.
  const refusal = route.indexOf("email_not_verified");
  const token = route.indexOf('signAccessToken(payload)');
  assert.ok(refusal > -1 && token > -1 && refusal < token);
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

test('unverified accounts never pass the sign-in policy, even without email delivery', () => {
  const policy = read('src/server/email-verification.ts');
  const login = read('app/api/auth/login/route.ts');

  assert.match(read('src/server/email.ts'), /export function isEmailDeliveryConfigured/);
  assert.match(policy, /return input\.emailVerified/);
  assert.doesNotMatch(policy, /EMAIL_VERIFICATION_ENFORCED|EMAIL_VERIFICATION_GRACE_MINUTES/);
  assert.match(login, /emailVerificationAllowsSignIn\(\{/);
  assert.match(login, /error: 'email_not_verified'/);
  assert.match(read('app/api/auth/refresh/route.ts'), /!user\.emailVerified/);
  assert.match(read('src/server/middleware.ts'), /!account\?\.emailVerified/);

  const docs = read('ENVIRONMENT_VARIABLES.md');
  assert.match(docs, /ignored if still present in deployment settings/);
});

test('the client routes unverified users to the verification page', () => {
  const loginPage = read('app/login/page.tsx');
  assert.match(loginPage, /err\.code === "email_not_verified"/);
  assert.match(loginPage, /resendVerificationEmail\(email, church\.slug/);
  assert.match(loginPage, /\/verify-email\?email=/);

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
  assert.match(middleware, /!account\?\.emailVerified \|\| !account\.isActive/);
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
