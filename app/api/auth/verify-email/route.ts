import { NextResponse } from 'next/server';
import { queryOne } from '@/src/server/db';
import {
  issueRefreshToken,
  normalizeEmail,
  refreshCookie,
  sessionCookie,
  signAccessToken,
} from '@/src/server/auth';
import { createOtp, verifyOtp } from '@/src/server/otp';
import { sendVerificationEmail } from '@/src/server/email';
import {
  buildVerificationLink,
  createEmailVerificationToken,
  verifyEmailVerificationToken,
} from '@/src/server/email-verification';
import { syncServantFromUser } from '@/src/server/servants';
import { getFirebaseAdminAuth, isFirebaseAdminConfigured } from '@/src/server/firebase/admin';
import { verifyFirebaseIdToken } from '@/src/server/firebase/verify';
import {
  badRequest,
  forbidden,
  serverError,
  getAccessContext,
  getAuthUser,
} from '@/src/server/middleware';
import { applyTenantCookie, withResolvedTenant } from '@/src/server/tenant/route';
import { getAppOrigin } from '@/src/server/platform/config';
import {
  getRequestIp,
  rateLimit,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  let body: {
    email?: string;
    code?: string;
    token?: string;
    idToken?: string;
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
  const email = rawEmail ? normalizeEmail(rawEmail) : '';
  const code = String(body.code || '').trim();
  const linkToken = String(body.token || '').trim();
  const action = String(body.action || '').trim().toLowerCase();
  const firebaseIdToken = String(body.idToken || '').trim();
  const explicitSlug = (body.church || body.churchSlug || '').trim().toLowerCase() || null;

  if (!email && !linkToken) {
    return badRequest('البريد الإلكتروني مطلوب');
  }

  const ip = getRequestIp(req);

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      // -----------------------------------------------------------------------
      // Resend verification code & link
      // -----------------------------------------------------------------------
      if (action === 'resend') {
        if (!email) {
          return badRequest('البريد الإلكتروني مطلوب');
        }

        const auth = await getAuthUser(req);
        if (auth?.email && normalizeEmail(auth.email) !== email) {
          return forbidden('لا يمكنك إعادة إرسال تأكيد لبريد مستخدم آخر');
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
          const { code: newCode } = await createOtp(unverifiedUser.id, 'email_verification');
          const { token } = await createEmailVerificationToken({
            userId: unverifiedUser.id,
            email: unverifiedUser.email,
            churchId: tenant.churchId,
          });
          const origin = getAppOrigin();
          const verificationUrl = origin
            ? buildVerificationLink(origin, token, tenant.slug)
            : undefined;
          await sendVerificationEmail(
            unverifiedUser.email,
            newCode,
            verificationUrl ? { verificationUrl } : undefined,
          );
        }

        // Generic response to avoid account enumeration
        return NextResponse.json({
          success: true,
          message: 'إذا كان الحساب مسجلاً وبحاجة إلى تأكيد، تم إرسال رمز ورابط تحقق جديد إلى بريدك الإلكتروني.',
        });
      }

      // -----------------------------------------------------------------------
      // Verify email with signed link token OR 6-digit OTP
      // -----------------------------------------------------------------------
      const rateKey = email ? `verify-email:${ip}:${email}` : `verify-email:${ip}:token`;
      const verifyLimit = rateLimit(rateKey, 10, 15 * 60);
      if (!verifyLimit.allowed) {
        return rateLimitedResponse(verifyLimit.retryAfterSeconds);
      }

      let targetEmail = email;
      let verifiedUserIdFromToken: string | null = null;
      let firebaseEmailVerified = false;

      if (action === 'firebase_confirmed') {
        if (!email) return badRequest('البريد الإلكتروني مطلوب');

        if (firebaseIdToken) {
          let firebaseUser;
          try {
            firebaseUser = await verifyFirebaseIdToken(firebaseIdToken);
          } catch {
            return forbidden('تعذر التحقق من تأكيد البريد الإلكتروني');
          }
          if (
            !firebaseUser.emailVerified ||
            !firebaseUser.email ||
            normalizeEmail(firebaseUser.email) !== email
          ) {
            return forbidden('لم يتم تأكيد هذا البريد الإلكتروني في Firebase');
          }
          firebaseEmailVerified = true;
        } else if (isFirebaseAdminConfigured()) {
          try {
            const firebaseUser = await getFirebaseAdminAuth().getUserByEmail(email);
            firebaseEmailVerified =
              firebaseUser.emailVerified &&
              !firebaseUser.disabled &&
              normalizeEmail(firebaseUser.email || '') === email;
          } catch (firebaseError) {
            if ((firebaseError as { code?: string })?.code !== 'auth/user-not-found') {
              throw firebaseError;
            }
          }
        }

        if (!firebaseEmailVerified) {
          return forbidden('لم يتم تأكيد هذا البريد الإلكتروني في Firebase');
        }
      } else if (linkToken) {
        const tokenCheck = await verifyEmailVerificationToken(linkToken, tenant.churchId);
        if (!tokenCheck.valid) {
          if (tokenCheck.reason === 'expired') {
            return badRequest('انتهت صلاحية رابط التأكيد، اطلب رابطًا جديدًا');
          }
          if (tokenCheck.reason === 'already_used') {
            return badRequest('تم استخدام رابط التأكيد مسبقًا أو انتهت صلاحيته');
          }
          return badRequest('رابط تأكيد البريد الإلكتروني غير صالح');
        }
        if (targetEmail && targetEmail !== tokenCheck.email) {
          return forbidden('رابط التأكيد لا يطابق هذا البريد الإلكتروني');
        }
        targetEmail = tokenCheck.email;
        verifiedUserIdFromToken = tokenCheck.userId;
      } else if (!firebaseEmailVerified && !code) {
        return badRequest('رمز التحقق مطلوب');
      }

      const auth = await getAuthUser(req);
      if (auth?.email && normalizeEmail(auth.email) !== targetEmail) {
        return forbidden('لا يمكنك تأكيد بريد مستخدم آخر');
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
        [targetEmail],
      );

      if (!user || (verifiedUserIdFromToken && user.id !== verifiedUserIdFromToken)) {
        return badRequest('البريد الإلكتروني أو رمز التحقق غير صالح');
      }

      if (user.emailVerified && user.isActive) {
        return badRequest('تم تأكيد الحساب بالفعل، يمكنك تسجيل الدخول مباشرة');
      }

      if (!linkToken && !firebaseEmailVerified) {
        const otpResult = await verifyOtp(user.id, code, 'email_verification');
        if (!otpResult.valid) {
          return badRequest(otpResult.message || 'رمز التحقق غير صحيح');
        }
      }

      // Activate user account and mark email verified
      const activatedUser = await queryOne<{
        id: string;
        name: string;
        email: string;
        phone: string;
        role: string;
        servantRole: string | null;
        grades: string[];
        avatar: string | null;
        emailVerified: boolean;
      }>(
        `UPDATE "users"
         SET "emailVerified" = true,
             "isActive" = true,
             "updatedAt" = now()
         WHERE "id" = $1
         RETURNING "id", "name", "email", "phone", "role", "servantRole", "grades", "avatar", "emailVerified"`,
        [user.id],
      );

      if (!activatedUser) {
        return serverError('فشل تفعيل الحساب');
      }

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
        accessToken,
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

      const [refreshName, refreshVal, refreshOpts] = refreshCookie(
        refreshToken.token,
        refreshToken.expiresAt,
      );
      res.cookies.set(refreshName, refreshVal, refreshOpts);

      const [sessionName, sessionValue, sessionOptions] = sessionCookie(refreshToken.expiresAt);
      res.cookies.set(sessionName, sessionValue, sessionOptions);

      return applyTenantCookie(res, tenant.slug);
    } catch (error: unknown) {
      console.error('Email verification error:', error);
      return serverError('حدث خطأ أثناء تأكيد البريد الإلكتروني');
    }
  });
}
