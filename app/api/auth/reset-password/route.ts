import { NextResponse } from 'next/server';
import { withResolvedTenant } from '@/src/server/tenant/route';
import { queryOne, transaction } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  hashPassword,
  normalizeEmail,
  validatePasswordStrength,
} from '@/src/server/auth';
import { verifyOtp } from '@/src/server/otp';
import { isEmailDeliveryActive } from '@/src/server/email';
import { claimPendingClassLeadership } from '@/src/server/class-leader';
import { badRequest, jsonResponse, serverError } from '@/src/server/middleware';
import { getRequestIp, rateLimit, rateLimitedResponse, requireSameOrigin } from '@/src/server/security';

const INVALID_RESET_CODE_MESSAGE = 'الكود غير صحيح أو انتهت صلاحيته';

/**
 * Complete a password reset with the emailed one-time code.
 *
 * The church slug may travel in the body because the request can arrive on the
 * central domain. `withResolvedTenant` still lets the Host header win and
 * rejects a slug that contradicts it, so the code is only accepted in the
 * church whose database issued it.
 *
 * The reset also revokes every outstanding refresh token, which is what lets
 * the real owner of a hardened account regain access: the OTP proves control
 * of the email even though the old password is no longer usable.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  if (!isEmailDeliveryActive()) {
    return NextResponse.json(
      {
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
        message: 'Password reset by email is unavailable until the official sender domain is configured.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limit = rateLimit(`reset:${getRequestIp(req)}`, 10, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  let body: {
    email?: unknown;
    phone?: unknown;
    code?: unknown;
    newPassword?: unknown;
    church?: unknown;
    churchSlug?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات غير صالحة');
  }

  const rawChurch =
    typeof body.church === 'string'
      ? body.church
      : typeof body.churchSlug === 'string'
        ? body.churchSlug
        : '';
  const explicitSlug = rawChurch.trim().toLowerCase() || null;

  return withResolvedTenant(req, explicitSlug, async () => {
    try {
      // The request body is untrusted: read the two string fields explicitly so
      // the OTP and the new password are validated as strings, not objects.
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const rawIdentifier = String(body.email || body.phone || '').trim();
      const identifier = body.email ? normalizeEmail(rawIdentifier) : rawIdentifier;

      if (!identifier || !code || !newPassword) {
        return badRequest('البريد الإلكتروني، الكود، وكلمة المرور الجديدة مطلوبة');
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
        return badRequest(INVALID_RESET_CODE_MESSAGE);
      }

      const otpResult = await verifyOtp(user.id, String(code), 'password_reset');
      if (!otpResult.valid) {
        return badRequest(INVALID_RESET_CODE_MESSAGE);
      }

      const hashedPassword = await hashPassword(newPassword);
      const tenant = requireTenantContext();

      // The password change and the session revocation must land together in
      // the same church: changing the password while an old refresh token stays
      // valid would leave a stolen session with access to a just-secured
      // account, and revoking without the change would leave the old password
      // usable. The code was already consumed by verifyOtp, so a failed
      // transaction leaves no half-changed account: the owner requests a new
      // code and retries.
      await transaction([
        {
          text: `UPDATE "users" SET "password" = $1, "emailVerified" = true, "updatedAt" = now() WHERE "id" = $2`,
          params: [hashedPassword, user.id],
        },
        {
          text: `UPDATE "refresh_tokens" SET "revokedAt" = now()
                 WHERE "userId" = $1 AND "churchId" = $2 AND "revokedAt" IS NULL`,
          params: [user.id, tenant.churchId],
        },
      ]);

      // The reset proved the mailbox, so a leadership slot recorded at
      // registration can now be claimed. Failure never blocks the reset.
      try {
        await claimPendingClassLeadership(user.id);
      } catch (claimError) {
        console.warn('[reset-password] leadership claim skipped:', claimError);
      }

      return jsonResponse({
        message: 'تم تغيير كلمة المرور بنجاح. سجّل الدخول مرة أخرى.',
      });
    } catch (error) {
      console.error('Reset password error:', error);
      return serverError('حدث خطأ أثناء إعادة تعيين كلمة المرور');
    }
  });
}
