import { createEmailVerificationLink, createOtp } from './otp';
import { isEmailDeliveryActive, sendVerificationEmail } from './email';
import { getAppBaseUrl } from './platform/config';

/**
 * Email verification is temporarily paused while Resend delivery is disabled.
 * When `EMAIL_DELIVERY_ENABLED=true` is set, every new session once again
 * requires a verified mailbox.
 */
export function isEmailVerificationRequired(): boolean {
  return isEmailDeliveryActive();
}

/** True when email verification is paused, or after the account has proven mailbox ownership. */
export function emailVerificationAllowsSignIn(input: {
  emailVerified: boolean;
}): boolean {
  if (!isEmailVerificationRequired()) return true;
  return input.emailVerified;
}

/**
 * The link must survive being opened in a different browser, so the church slug
 * travels inside it. The verification endpoint still resolves the tenant
 * server-side; the slug is only a selector, never an authorisation claim.
 */
function verificationLink(
  token: string,
  churchSlug: string | undefined,
  origin: string | undefined,
): string | undefined {
  const base = getAppBaseUrl() || origin?.trim().replace(/\/+$/, '') || '';
  if (!base) return undefined;
  try {
    const url = new URL('/verify-email', base);
    url.searchParams.set('token', token);
    if (churchSlug) url.searchParams.set('church', churchSlug);
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Best-effort public origin for links when `APP_BASE_URL` is not configured. */
export function requestOrigin(req: Request): string | undefined {
  try {
    return new URL(req.url).origin;
  } catch {
    return undefined;
  }
}

/**
 * Issue a fresh 6-digit code and one-time link, then send both in one message.
 * Never throws; returns whether the transport accepted the message.
 */
export async function issueEmailVerificationCode(
  userId: string,
  email: string,
  options: { churchSlug?: string; origin?: string } = {},
): Promise<boolean> {
  try {
    if (!isEmailDeliveryActive()) return false;
    const { code } = await createOtp(userId, 'email_verification');
    const { token } = await createEmailVerificationLink(userId);
    const link = verificationLink(token, options.churchSlug, options.origin);
    return await sendVerificationEmail(email, code, link);
  } catch (error) {
    console.error(
      '[email-verification] could not issue a verification message:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}
