import { createOtp, verifyOtp } from './otp';
import { isEmailDeliveryActive, sendOtpEmail } from './email';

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
 * Login is email + password only. The emailed second factor is codewise kept
 * for a future opt-in, but it stays off unless `LOGIN_TWO_FACTOR_ENABLED=true`
 * AND Resend is actively delivering mail. Re-enabling email delivery alone must
 * never silently reintroduce an OTP step the login UI no longer offers.
 */
export function isLoginTwoFactorRequired(): boolean {
  return process.env.LOGIN_TWO_FACTOR_ENABLED === 'true' && isEmailDeliveryActive();
}

/** Creates a fresh code and sends it; older codes for this purpose stop matching. */
export async function issueLoginCode(userId: string, email: string): Promise<boolean> {
  const { code } = await createOtp(userId, LOGIN_2FA_PURPOSE);
  return sendOtpEmail(email, code, 'login_2fa');
}

export async function verifyLoginCode(userId: string, code: string) {
  return verifyOtp(userId, code, LOGIN_2FA_PURPOSE);
}
