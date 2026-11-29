import { withResolvedTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  hashPassword,
  normalizeEmail,
  revokeAllUserRefreshTokens,
  validatePasswordStrength,
} from '@/src/server/auth';
import { verifyOtp } from '@/src/server/otp';
import {
  FirebaseAuthEmailError,
  completeFirebasePasswordReset,
  verifyFirebasePassword,
} from '@/src/server/firebase/auth-emails';
import {
  firebasePasswordResetStateHash,
  verifyFirebasePasswordResetState,
} from '@/src/server/firebase/password-reset';
import { badRequest, jsonResponse, serverError } from '@/src/server/middleware';
import { getRequestIp, rateLimit, rateLimitedResponse, requireSameOrigin } from '@/src/server/security';

/**
 * Complete a password reset with the OTP sent by /api/auth/forgot-password.
 * The church must be resolved the same way it was when the code was created,
 * otherwise the code is looked up in the wrong tenant database.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const limit = rateLimit(`reset:${getRequestIp(req)}`, 10, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  let body: {
    email?: string;
    phone?: string;
    code?: string;
    newPassword?: string;
    oobCode?: string;
    state?: string;
    church?: string;
    churchSlug?: string;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات غير صالحة');
  }

  const explicitSlug =
    (typeof body.church === 'string' ? body.church : body.churchSlug)?.trim().toLowerCase() ||
    null;

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      const { code, newPassword } = body;
      const oobCode = typeof body.oobCode === 'string' ? body.oobCode.trim() : '';
      const stateToken = typeof body.state === 'string' ? body.state.trim() : '';

      if (stateToken) {
        if (!newPassword) {
          return badRequest('رابط إعادة التعيين غير صالح أو منتهي الصلاحية');
        }

        const passwordError = validatePasswordStrength(newPassword);
        if (passwordError) return badRequest(passwordError);

        const stateResult = await verifyFirebasePasswordResetState(
          stateToken,
          tenant.churchId,
        );
        if (!stateResult.valid) {
          return badRequest(
            stateResult.reason === 'expired'
              ? 'انتهت صلاحية رابط إعادة التعيين، اطلب رابطًا جديدًا'
              : 'رابط إعادة التعيين غير صالح',
          );
        }

        let firebaseResult: { email: string };
        try {
          if (oobCode) {
            try {
              firebaseResult = await completeFirebasePasswordReset({
                oobCode,
                newPassword,
              });
            } catch (error) {
              if (
                !(error instanceof FirebaseAuthEmailError) ||
                !['INVALID_OOB_CODE', 'EXPIRED_OOB_CODE'].includes(error.code)
              ) {
                throw error;
              }
              firebaseResult = await verifyFirebasePassword({
                email: stateResult.state.email,
                password: newPassword,
              });
            }
          } else {
            firebaseResult = await verifyFirebasePassword({
              email: stateResult.state.email,
              password: newPassword,
            });
          }
        } catch (firebaseError) {
          if (
            firebaseError instanceof FirebaseAuthEmailError &&
            [
              'INVALID_OOB_CODE',
              'EXPIRED_OOB_CODE',
              'INVALID_PASSWORD',
              'INVALID_LOGIN_CREDENTIALS',
              'EMAIL_NOT_FOUND',
            ].includes(firebaseError.code)
          ) {
            return badRequest('رابط إعادة التعيين أو كلمة السر غير صالح');
          }
          throw firebaseError;
        }
        if (normalizeEmail(firebaseResult.email) !== stateResult.state.email) {
          return badRequest('رابط إعادة التعيين لا يطابق هذا الحساب');
        }

        const hashedPassword = await hashPassword(newPassword);
        const updatedUser = await queryOne<{ id: string }>(
          `WITH consumed AS (
             UPDATE "otp_codes"
             SET "consumedAt" = now()
             WHERE "userId" = $1
               AND "purpose" = 'firebase_password_reset'
               AND "codeHash" = $2
               AND "consumedAt" IS NULL
               AND "expiresAt" > now()
               AND EXISTS (
                 SELECT 1 FROM "users"
                 WHERE "id" = $1 AND lower("email") = $3
               )
             RETURNING "userId"
           ),
           updated_user AS (
             UPDATE "users"
             SET "password" = $4, "emailVerified" = true, "updatedAt" = now()
             FROM consumed
             WHERE "users"."id" = consumed."userId"
               AND lower("users"."email") = $3
             RETURNING "users"."id"
           ),
           revoked AS (
             UPDATE "refresh_tokens"
             SET "revokedAt" = now()
             FROM updated_user
             WHERE "refresh_tokens"."userId" = updated_user."id"
               AND "refresh_tokens"."churchId" = $5
               AND "refresh_tokens"."revokedAt" IS NULL
             RETURNING "refresh_tokens"."id"
           )
           SELECT "id" FROM updated_user`,
          [
            stateResult.state.userId,
            firebasePasswordResetStateHash(stateResult.state.jti),
            stateResult.state.email,
            hashedPassword,
            tenant.churchId,
          ],
        );

        if (!updatedUser) {
          return badRequest('رابط إعادة التعيين مستخدم أو غير صالح');
        }

        return jsonResponse({
          message: 'تم تغيير كلمة المرور بنجاح. سجّل الدخول مرة أخرى.',
        });
      }

      const rawIdentifier = String(body.email || body.phone || '').trim();
      const identifier = body.email ? normalizeEmail(rawIdentifier) : rawIdentifier;

      if (!identifier || !code || !newPassword) {
        return badRequest('البريد الإلكتروني وكود التحقق وكلمة المرور الجديدة مطلوبة');
      }

      const passwordError = validatePasswordStrength(newPassword);
      if (passwordError) return badRequest(passwordError);

      const isEmail = identifier.includes('@');
      const user = await queryOne<{ id: string }>(
        isEmail
          ? `SELECT "id" FROM "users" WHERE lower("email") = $1 LIMIT 1`
          : `SELECT "id" FROM "users" WHERE "phone" = $1 LIMIT 1`,
        [identifier],
      );

      if (!user) {
        return badRequest('الكود غير صحيح أو انتهت صلاحيته');
      }

      const otpResult = await verifyOtp(user.id, String(code), 'password_reset');
      if (!otpResult.valid) {
        return badRequest(otpResult.message || 'الكود غير صحيح أو انتهت صلاحيته');
      }

      const hashedPassword = await hashPassword(newPassword);

      await query(
        `UPDATE "users" SET "password" = $1, "emailVerified" = true, "updatedAt" = now() WHERE "id" = $2`,
        [hashedPassword, user.id],
      );

      await revokeAllUserRefreshTokens(user.id);

      return jsonResponse({
        message: 'تم تغيير كلمة المرور بنجاح. سجّل الدخول مرة أخرى.',
      });
    } catch (error) {
      console.error('Reset password error:', error);
      return serverError('حدث خطأ أثناء إعادة تعيين كلمة المرور');
    }
  });
}
