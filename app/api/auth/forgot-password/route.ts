import { withResolvedTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import { createOtp } from '@/src/server/otp';
import { sendOtpEmail } from '@/src/server/email';
import { jsonResponse } from '@/src/server/middleware';
import { getRequestIp, rateLimit, rateLimitedResponse, requireSameOrigin } from '@/src/server/security';
import { normalizeEmail } from '@/src/server/auth';
import { sendFirebasePasswordResetEmail } from '@/src/server/firebase/auth-emails';
import { createFirebasePasswordResetState } from '@/src/server/firebase/password-reset';
import { getAppOrigin } from '@/src/server/platform/config';

const GENERIC_MESSAGE =
  'إذا كان الحساب مسجلًا، فستصلك تعليمات استعادة كلمة المرور على بريده الإلكتروني.';

/**
 * Password-reset request.
 *
 * The church is resolved from the request (explicit slug from the auth link,
 * the Host header, or the tenant cookie hint) exactly like sign-in, so the
 * reset code is only ever created inside the correct church database.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const limit = rateLimit(`forgot:${getRequestIp(req)}`, 5, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  let body: {
    email?: string;
    phone?: string;
    church?: string;
    churchSlug?: string;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ message: GENERIC_MESSAGE });
  }

  const explicitSlug =
    (typeof body.church === 'string' ? body.church : body.churchSlug)?.trim().toLowerCase() ||
    null;

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      const rawIdentifier = String(body.email || body.phone || '').trim();
      const identifier = body.email ? normalizeEmail(rawIdentifier) : rawIdentifier;

      if (identifier) {
        const isEmail = identifier.includes('@');
        const user = await queryOne<{ id: string; email: string; name: string }>(
          isEmail
            ? `SELECT "id", "email", "name" FROM "users" WHERE lower("email") = $1 AND "isActive" = true LIMIT 1`
            : `SELECT "id", "email", "name" FROM "users" WHERE "phone" = $1 AND "isActive" = true LIMIT 1`,
          [identifier],
        );

        if (user) {
          if (isEmail) {
            let stateHash: string | null = null;
            try {
              const state = await createFirebasePasswordResetState({
                userId: user.id,
                email: user.email,
                churchId: tenant.churchId,
              });
              stateHash = state.tokenHash;
              const appOrigin = getAppOrigin();
              if (!appOrigin) {
                throw new Error('APP_BASE_URL is required for Firebase password reset.');
              }
              const continueUrl = new URL('/reset-password', appOrigin);
              continueUrl.searchParams.set('email', user.email);
              continueUrl.searchParams.set('church', tenant.slug);
              continueUrl.searchParams.set('state', state.token);
              continueUrl.searchParams.set('firebaseReset', '1');
              await sendFirebasePasswordResetEmail({
                email: user.email,
                continueUrl: continueUrl.toString(),
              });
              return jsonResponse({ message: GENERIC_MESSAGE });
            } catch (firebaseError) {
              if (stateHash) {
                try {
                  await queryOne(
                    `UPDATE "otp_codes" SET "consumedAt" = now()
                     WHERE "userId" = $1 AND "purpose" = 'firebase_password_reset'
                       AND "codeHash" = $2 AND "consumedAt" IS NULL
                     RETURNING "id"`,
                    [user.id, stateHash],
                  );
                } catch (cleanupError) {
                  console.error(
                    '[ForgotPassword] Failed to invalidate an unsent Firebase reset state:',
                    cleanupError instanceof Error ? cleanupError.name : 'UnknownError',
                  );
                }
              }
              console.warn(
                '[ForgotPassword] Firebase reset email unavailable; using OTP fallback:',
                firebaseError instanceof Error ? firebaseError.name : 'UnknownError',
              );
            }
          }

          const { code } = await createOtp(user.id, 'password_reset');
          const sent = await sendOtpEmail(user.email, code);
          if (!sent) {
            console.warn('[ForgotPassword] OTP email transport did not send a message.');
          }
        }
      }
    } catch (error) {
      console.warn('[ForgotPassword] Process error:', error);
    }

    // The same response is returned whether or not the account exists, so the
    // endpoint cannot be used to enumerate users inside a church.
    return jsonResponse({ message: GENERIC_MESSAGE });
  });
}
