import { createOtp } from './otp';
import { sendVerificationEmail } from './email';

/**
 * Email verification is the primary proof that an account owns its mailbox.
 *
 * It is enforced at sign-in (and at the Firebase session exchange) so that an
 * account created with an address the registrant does not own never receives an
 * application session. Enforcement is skipped only when the deployment cannot
 * deliver a code at all, or when it is explicitly turned off.
 */

function flag(name: string): string {
  return (process.env[name] || '').trim().toLowerCase();
}

/** True when SMTP can actually deliver a verification code. */
export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      (process.env.MAIL_FROM || process.env.SMTP_USER),
  );
}

/**
 * `EMAIL_VERIFICATION_ENFORCED`:
 *   - `true`  → always required (configure SMTP first, or accounts cannot activate)
 *   - `false` → never required (an account is trusted as soon as it registers)
 *   - unset   → required only when SMTP is configured, so a deployment without
 *               an email transport never locks new accounts out
 */
export function isEmailVerificationRequired(): boolean {
  const override = flag('EMAIL_VERIFICATION_ENFORCED');
  if (override === 'false' || override === '0' || override === 'off') return false;
  if (override === 'true' || override === '1' || override === 'on') return true;
  return isSmtpConfigured();
}

/**
 * Optional onboarding window (minutes) in which an unverified account may still
 * sign in. Keep it at `0`: a non-zero window re-opens address squatting for the
 * length of the window.
 */
export function emailVerificationGraceMs(): number {
  const minutes = Number(process.env.EMAIL_VERIFICATION_GRACE_MINUTES || 0);
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  return Math.min(minutes, 7 * 24 * 60) * 60_000;
}

/**
 * Deployment cut-off for the policy. Accounts created before this instant keep
 * the old behaviour, so enabling enforcement cannot lock out people who
 * registered while unverified sign-in was still allowed. Keep this value stable:
 * moving it forward re-admits unverified accounts.
 */
export function emailVerificationEnforcedSinceMs(): number | null {
  const raw = (process.env.EMAIL_VERIFICATION_ENFORCED_SINCE || '').trim();
  if (!raw) return null;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

/** True when the account may sign in without having proven mailbox ownership. */
export function emailVerificationAllowsSignIn(input: {
  emailVerified: boolean;
  createdAt?: Date | string | null;
}): boolean {
  if (input.emailVerified) return true;
  if (!isEmailVerificationRequired()) return true;

  const createdAt = input.createdAt ? new Date(input.createdAt).getTime() : NaN;

  // Legacy accounts predate the policy and were trusted at sign-up time.
  const since = emailVerificationEnforcedSinceMs();
  if (since !== null && Number.isFinite(createdAt) && createdAt < since) return true;

  const graceMs = emailVerificationGraceMs();
  if (graceMs <= 0) return false;
  if (!Number.isFinite(createdAt)) return false;
  return Date.now() - createdAt < graceMs;
}

/** Issue a fresh code and send it. Never throws; returns whether it was sent. */
export async function issueEmailVerificationCode(
  userId: string,
  email: string,
): Promise<boolean> {
  try {
    const { code } = await createOtp(userId, 'email_verification');
    return await sendVerificationEmail(email, code);
  } catch (error) {
    console.error(
      '[email-verification] could not issue a code:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}
