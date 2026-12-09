import { NextResponse } from 'next/server';
import { queryOne } from '@/src/server/db';
import {
  accessCookie,
  issueRefreshToken,
  normalizeEmail,
  refreshCookie,
  sessionCookie,
  signAccessToken,
} from '@/src/server/auth';
import { consumeEmailVerificationLink, verifyOtp } from '@/src/server/otp';
import { isEmailDeliveryActive } from '@/src/server/email';
import {
  issueEmailVerificationCode,
  requestOrigin,
} from '@/src/server/email-verification';
import { syncServantFromUser } from '@/src/server/servants';
import { claimPendingClassLeadership } from '@/src/server/class-leader';
import { badRequest, serverError, getAccessContext } from '@/src/server/middleware';
import { applyTenantCookie, withResolvedTenant } from '@/src/server/tenant/route';
import type { TenantContext } from '@/src/server/tenant/context';
import {
  getRequestIp,
  rateLimit,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';

/** One message for every bad link: never reveal whether the token existed. */
const INVALID_LINK_MESSAGE =
  'رابط التحقق غير صالح أو انتهت صلاحيته، اطلب رابطًا جديدًا';
const INVALID_CODE_MESSAGE = 'رمز التحقق غير صالح أو انتهت صلاحيته';

interface VerifiableUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  servantRole: string | null;
  grades: string[];
  avatar: string | null;
}

/**
 * Activate the already-updated user row and mint the application session.
 * Shared by the link and the 6-digit code paths so both produce the exact same
 * cookies, access token and church binding.
 */
async function issueVerifiedSession(
  activatedUser: VerifiableUser,
  tenant: TenantContext,
): Promise<NextResponse> {
  // Sync the servant record and establish an unambiguous userId link. A
  // conflicting legacy phone/email must not block an already verified account
  // from signing in; an administrator can resolve the duplicate.
  try {
    await syncServantFromUser({
      userId: activatedUser.id,
      name: activatedUser.name,
      phone: activatedUser.phone,
      email: activatedUser.email,
      role: activatedUser.role,
      servantRole: activatedUser.servantRole || undefined,
      avatar: activatedUser.avatar,
      grades: activatedUser.grades,
    });
  } catch (syncError) {
    console.error('Servant sync after email verification failed:', syncError);
  }

  // A class leader takes the leadership slot only now that the mailbox is
  // proven. A failed claim never blocks the account from signing in.
  try {
    await claimPendingClassLeadership(activatedUser.id);
  } catch (claimError) {
    console.warn('[verify-email] leadership claim skipped:', claimError);
  }

  const payload = {
    sub: activatedUser.id,
    role: activatedUser.role,
    name: activatedUser.name,
    email: activatedUser.email,
    tid: tenant.churchId,
  };
  const access = await getAccessContext(payload);

  const accessToken = await signAccessToken(payload);
  const refreshToken = await issueRefreshToken(activatedUser.id);

  const res = NextResponse.json({
    user: {
      ...activatedUser,
      servantRole: access.servantRole,
      servantId: access.servantId,
      classIds: access.classIds,
      ledClassIds: access.ledClassIds ?? [],
      permissions: access.permissions,
    },
    church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
  });

  const [accessName, accessValue, accessOptions] = accessCookie(accessToken);
  res.cookies.set(accessName, accessValue, accessOptions);

  const [refreshName, refreshVal, refreshOpts] = refreshCookie(
    refreshToken.token,
    refreshToken.expiresAt,
  );
  res.cookies.set(refreshName, refreshVal, refreshOpts);

  const [sessionName, sessionValue, sessionOptions] = sessionCookie(refreshToken.expiresAt);
  res.cookies.set(sessionName, sessionValue, sessionOptions);

  return applyTenantCookie(res, tenant.slug);
}

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  let body: {
    email?: string;
    code?: string;
    token?: string;
    action?: string;
    church?: string;
    churchSlug?: string;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات غير صالحة');
  }

  const rawEmail = String(body.email || '').trim();
  const email = normalizeEmail(rawEmail);
  const code = String(body.code || '').trim();
  const token = String(body.token || '').trim();
  const action = String(body.action || '').trim().toLowerCase();
  const explicitSlug = (body.church || body.churchSlug || '').trim().toLowerCase() || null;

  const ip = getRequestIp(req);

  // -------------------------------------------------------------------------
  // One-time verification link
  // -------------------------------------------------------------------------
  if (token) {
    const linkLimit = rateLimit(`verify-link:${ip}`, 20, 15 * 60);
    if (!linkLimit.allowed) return rateLimitedResponse(linkLimit.retryAfterSeconds);

    return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
      try {
        // The token row lives inside this church's database, so a link issued
        // for one church can never activate an account in another one.
        const consumed = await consumeEmailVerificationLink(token);
        if (!consumed.valid || !consumed.userId) {
          return badRequest(INVALID_LINK_MESSAGE);
        }

        const user = await queryOne<VerifiableUser & { emailVerified: boolean; isActive: boolean }>(
          `SELECT "id", "name", "email", "phone", "role", "servantRole", "grades",
                  "avatar", "emailVerified", "isActive"
           FROM "users"
           WHERE "id" = $1
           LIMIT 1`,
          [consumed.userId],
        );

        if (!user || !user.isActive) {
          return badRequest(INVALID_LINK_MESSAGE);
        }

        // The link was valid and has now been consumed. If the mailbox was
        // already proven (for example by the code in the same email), do not
        // create a second session; send the user to sign in instead.
        if (user.emailVerified) {
          const res = NextResponse.json({
            success: true,
            alreadyVerified: true,
            church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
            message: 'تم تأكيد الحساب بالفعل، يمكنك تسجيل الدخول مباشرة',
          });
          return applyTenantCookie(res, tenant.slug);
        }

        const activatedUser = await queryOne<VerifiableUser>(
          `UPDATE "users"
           SET "emailVerified" = true,
               "isActive" = true,
               "updatedAt" = now()
           WHERE "id" = $1
           RETURNING "id", "name", "email", "phone", "role", "servantRole", "grades", "avatar"`,
          [user.id],
        );

        if (!activatedUser) {
          return serverError('فشل تفعيل الحساب');
        }

        return issueVerifiedSession(activatedUser, tenant);
      } catch (error: unknown) {
        console.error('Email link verification error:', error);
        return serverError('حدث خطأ أثناء تأكيد البريد الإلكتروني');
      }
    });
  }

  if (!email) {
    return badRequest('البريد الإلكتروني مطلوب');
  }

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      // -----------------------------------------------------------------------
      // Resend verification code and link
      // -----------------------------------------------------------------------
      if (action === 'resend') {
        if (!isEmailDeliveryActive()) {
          return NextResponse.json(
            {
              code: 'EMAIL_DELIVERY_UNAVAILABLE',
              message: 'Email delivery is unavailable until the official sender domain is configured. This account remains unverified.',
            },
            { status: 503, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const resendLimit = rateLimit(`resend-verify:${ip}:${email}`, 3, 10 * 60);
        if (!resendLimit.allowed) {
          return rateLimitedResponse(resendLimit.retryAfterSeconds);
        }

        const unverifiedUser = await queryOne<{ id: string; email: string; emailVerified: boolean }>(
          `SELECT "id", "email", "emailVerified" FROM "users"
           WHERE lower("email") = $1 LIMIT 1`,
          [email],
        );

        if (unverifiedUser && !unverifiedUser.emailVerified) {
          await issueEmailVerificationCode(unverifiedUser.id, unverifiedUser.email, {
            churchSlug: tenant.slug,
            origin: requestOrigin(req),
          });
        }

        // Generic response to avoid account enumeration
        return NextResponse.json({
          success: true,
          message: 'إذا كان الحساب مسجلاً وبحاجة إلى تأكيد، سيصلك رمز عند توفر خدمة إرسال البريد.',
        });
      }

      // -----------------------------------------------------------------------
      // Verify email with 6-digit OTP
      // -----------------------------------------------------------------------
      const verifyLimit = rateLimit(`verify-email:${ip}:${email}`, 10, 15 * 60);
      if (!verifyLimit.allowed) {
        return rateLimitedResponse(verifyLimit.retryAfterSeconds);
      }

      if (!code) {
        return badRequest(INVALID_CODE_MESSAGE);
      }

      const user = await queryOne<{
        id: string;
        name: string;
        email: string;
        phone: string;
        role: string;
        servantRole: string | null;
        grades: string[];
        avatar: string | null;
        emailVerified: boolean;
        isActive: boolean;
      }>(
        `SELECT "id", "name", "email", "phone", "role", "servantRole", "grades", "avatar", "emailVerified", "isActive"
         FROM "users"
         WHERE lower("email") = $1
         LIMIT 1`,
        [email],
      );

      if (!user) {
        return badRequest(INVALID_CODE_MESSAGE);
      }

      if (user.emailVerified || !user.isActive) {
        return badRequest(INVALID_CODE_MESSAGE);
      }

      const otpResult = await verifyOtp(user.id, code, 'email_verification');
      if (!otpResult.valid) {
        return badRequest(INVALID_CODE_MESSAGE);
      }

      // Activate user account
      const activatedUser = await queryOne<VerifiableUser>(
        `UPDATE "users"
         SET "emailVerified" = true,
             "isActive" = true,
             "updatedAt" = now()
         WHERE "id" = $1
         RETURNING "id", "name", "email", "phone", "role", "servantRole", "grades", "avatar"`,
        [user.id],
      );

      if (!activatedUser) {
        return serverError('فشل تفعيل الحساب');
      }

      return issueVerifiedSession(activatedUser, tenant);
    } catch (error: unknown) {
      console.error('Email verification error:', error);
      return serverError('حدث خطأ أثناء تأكيد البريد الإلكتروني');
    }
  });
}
