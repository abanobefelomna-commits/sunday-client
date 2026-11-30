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

  assert.match(route, /isEmailVerificationRequired/);
  assert.match(route, /issueEmailVerificationCode\(user\.id, user\.email\)/);
  assert.match(route, /requiresEmailVerification: true/);

  const gate = route.indexOf('requiresEmailVerification: true');
  const session = route.indexOf('// Issue tokens and log the user in immediately.');

  assert.ok(gate > -1, 'the registration gate must exist');
  assert.ok(session > -1, 'the session issuance must exist');
  assert.ok(gate < session, 'the gate must run before tokens are issued');

  // The gate returns before any token is signed.
  const gateBlock = route.slice(gate, session);
  assert.match(gateBlock, /applyTenantCookie\(pending, tenant\.slug\)/);
  assert.doesNotMatch(gateBlock, /signAccessToken|issueRefreshToken/);
});

test('login refuses an unverified account with a structured code', () => {
  const route = read('app/api/auth/login/route.ts');

  assert.match(route, /import \{ emailVerificationAllowsSignIn \}/);
  assert.match(route, /"emailVerified", "createdAt"/);
  assert.match(route, /emailVerified: user\.emailVerified/);
  assert.match(route, /error: 'email_not_verified'/);
  assert.match(route, /status: 403/);

  // The refusal must happen before the session is minted.
  const refusal = route.indexOf("email_not_verified");
  const token = route.indexOf('signAccessToken(payload)');
  assert.ok(refusal > -1 && token > -1 && refusal < token);
});

test('the Firebase session exchange applies the same gate', () => {
  const route = read('app/api/auth/firebase/session/route.ts');

  assert.match(route, /emailVerificationAllowsSignIn/);
  assert.match(route, /user\.emailVerified \|\| firebaseUser\.emailVerified/);
  assert.match(route, /error: 'email_not_verified'/);

  const refusal = route.indexOf("email_not_verified");
  const token = route.indexOf('signAccessToken(payload)');
  assert.ok(refusal > -1 && token > -1 && refusal < token);

  // Linking still requires a verified Firebase email; an unverified address is
  // never used to attach a Firebase account to a local user.
  assert.match(route, /else if \(firebaseUser\.email && firebaseUser\.emailVerified\)/);
});

test('verification policy fails open only without an email transport', () => {
  const policy = read('src/server/email-verification.ts');

  assert.match(policy, /EMAIL_VERIFICATION_ENFORCED/);
  assert.match(policy, /EMAIL_VERIFICATION_GRACE_MINUTES/);
  assert.match(policy, /export function isSmtpConfigured/);
  assert.match(policy, /return isSmtpConfigured\(\)/);
  assert.match(policy, /if \(graceMs <= 0\) return false;/);
  assert.match(policy, /EMAIL_VERIFICATION_ENFORCED_SINCE/);
  assert.match(policy, /if \(since !== null && Number\.isFinite\(createdAt\) && createdAt < since\) return true;/);

  const docs = read('ENVIRONMENT_VARIABLES.md');
  assert.match(docs, /EMAIL_VERIFICATION_ENFORCED/);
  assert.match(docs, /EMAIL_VERIFICATION_GRACE_MINUTES/);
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
