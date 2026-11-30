import { createOtp, verifyOtp } from './otp';
import { sendOtpEmail } from './email';
import { isSmtpConfigured } from './email-verification';

/**
 * Second factor for a fresh password sign-in.
 *
 * The password is only the first factor: the endpoint mints a session after the
 * account also proves it can read its mailbox with a one-time code. Existing
 * sessions are not challenged again - a valid session keeps working until it
 * expires or is revoked, so reopening the app stays seamless.
 */
export const LOGIN_2FA_PURPOSE = 'login_2fa';

/**
 * Enforced whenever SMTP can deliver a code. Without an email transport the
 * factor cannot be completed at all, so the policy fails open instead of
 * locking every account out; `EMAIL_VERIFICATION_ENFORCED` controls how the
 * deployment treats unverified mailboxes.
 */
export function isLoginTwoFactorRequired(): boolean {
  return isSmtpConfigured();
}

/** Creates a fresh code and sends it; older codes for this purpose stop matching. */
export async function issueLoginCode(userId: string, email: string): Promise<boolean> {
  const { code } = await createOtp(userId, LOGIN_2FA_PURPOSE);
  return sendOtpEmail(email, code, 'login_2fa');
}

export async function verifyLoginCode(userId: string, code: string) {
  return verifyOtp(userId, code, LOGIN_2FA_PURPOSE);
}
