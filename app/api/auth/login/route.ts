import { NextResponse } from 'next/server';
import { queryOne } from '@/src/server/db';
import {
  verifyPassword,
  accessCookie,
  issueRefreshToken,
  signAccessToken,
  normalizeEmail,
  refreshCookie,
  sessionCookie,
} from '@/src/server/auth';
import { badRequest, unauthorized, serverError, getAccessContext } from '@/src/server/middleware';
import { applyTenantCookie, withResolvedTenant } from '@/src/server/tenant/route';
import { hostIdentifiesTenant } from '@/src/server/tenant/resolve';
import { findActiveMembershipsByIdentifier } from '@/src/server/platform/memberships';
import { resolveJoinCode } from '@/src/server/church-join-code';
import {
  getRequestIp,
  rateLimit,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { emailVerificationAllowsSignIn } from '@/src/server/email-verification';
import { isEmailDeliveryActive } from '@/src/server/email';
import { claimPendingClassLeadership } from '@/src/server/class-leader';
import {
  isLoginTwoFactorRequired,
  issueLoginCode,
  verifyLoginCode,
} from '@/src/server/login-two-factor';
import { userLocaleColumnAvailable } from '@/src/server/user-locale';

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  let body: {
    email?: string;
    phone?: string;
    password?: string;
    /** Second-factor code for the same email/password pair. */
    code?: string;
    church?: string;
    churchSlug?: string;
    churchCode?: string;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات الدخول غير صالحة');
  }

  const rawIdentifier = String(body.email || body.phone || '').trim();
  const identifier = body.email ? normalizeEmail(rawIdentifier) : rawIdentifier;
  const password = typeof body.password === 'string' ? body.password : '';
  let explicitSlug = (body.church || body.churchSlug || '').trim().toLowerCase() || null;
  const rawChurchCode = typeof body.churchCode === 'string' ? body.churchCode.trim() : '';

  if (!identifier || !password) {
    return badRequest('البريد الإلكتروني أو رقم الهاتف وكلمة المرور مطلوبة');
  }

  if (rawChurchCode) {
    const resolved = await resolveJoinCode(rawChurchCode);
    if (!resolved.ok) {
      return resolved.reason === 'unavailable'
        ? serverError('تعذر التحقق من رمز الكنيسة الآن. حاول مرة أخرى لاحقًا.')
        : badRequest('رمز الكنيسة غير صالح أو منتهي الصلاحية');
    }
    if (explicitSlug && explicitSlug !== resolved.slug) {
      return badRequest('رمز الكنيسة لا يخص الكنيسة المحددة');
    }
    explicitSlug = resolved.slug;
  }

  const ip = getRequestIp(req);
  const limit = rateLimit(`login:${ip}:${identifier}`, 10, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  let hostBound = false;
  try {
    hostBound = await hostIdentifiesTenant(req);
  } catch {
    hostBound = false;
  }

  // On the central domain (when the Host does not identify a church and no
  // church was explicitly specified), resolve the user's church from the
  // central Platform Database membership index instead of probing tenant DBs.
  if (!hostBound && !explicitSlug) {
    try {
      const memberships = await findActiveMembershipsByIdentifier(identifier);
      if (memberships.length === 0) {
        return unauthorized('بيانات الدخول غير صحيحة');
      }
      if (memberships.length > 1) {
        return NextResponse.json(
          {
            code: 'AMBIGUOUS_CHURCH_MEMBERSHIP',
            message:
              'هذا الحساب مرتبط بأكثر من كنيسة ولا يمكن تحديد الكنيسة تلقائيًا. يرجى الدخول من رابط كنيستك أو التواصل مع الإدارة.',
          },
          { status: 409 },
        );
      }
      explicitSlug = memberships[0].slug;
    } catch (error) {
      console.error('Central membership resolution error:', error);
      return serverError('تعذر تحديد الكنيسة الآن. حاول مرة أخرى لاحقًا.');
    }
  }

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      const isEmail = identifier.includes('@');
      const hasLocale = await userLocaleColumnAvailable();
      const user = await queryOne<{
        id: string;
        name: string;
        email: string;
        phone: string;
        role: string;
        grades: string[];
        avatar: string | null;
        password: string;
        isActive: boolean;
        emailVerified: boolean;
        locale?: 'ar' | 'en' | null;
      }>(
        isEmail
          ? `SELECT "id", "name", "email", "phone", "role", "grades", "avatar", "password", "isActive", "emailVerified"${hasLocale ? ', "locale"' : ''}
             FROM "users" WHERE lower("email") = $1 LIMIT 1`
          : `SELECT "id", "name", "email", "phone", "role", "grades", "avatar", "password", "isActive", "emailVerified"${hasLocale ? ', "locale"' : ''}
             FROM "users" WHERE "phone" = $1 LIMIT 1`,
        [identifier],
      );

      if (!user) {
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      const isValid = await verifyPassword(user.password, password);
      if (!isValid) {
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      if (!user.isActive) {
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      // Email verification is the primary proof of mailbox ownership. The
      // password was correct, so a specific code is safe to return: it tells the
      // client to send the user to the verification page instead of the app.
      if (
        !emailVerificationAllowsSignIn({
          emailVerified: user.emailVerified,
        })
      ) {
        const emailDeliveryActive = isEmailDeliveryActive();
        return NextResponse.json(
          {
            error: 'email_not_verified',
            code: emailDeliveryActive ? 'EMAIL_NOT_VERIFIED' : 'EMAIL_DELIVERY_UNAVAILABLE',
            message: emailDeliveryActive
              ? 'أكّد بريدك الإلكتروني أولًا، ثم اطلب رمزًا جديدًا من صفحة التأكيد إذا لم يصلك.'
              : 'This account remains unverified. Email delivery is unavailable until the official sender domain is configured.',
            email: user.email,
          },
          { status: 403 },
        );
      }

      // Second factor: the correct password alone never mints a session. The
      // account must also prove it can read its mailbox with a one-time code,
      // and every attempt re-verifies the password, so a bare code is useless.
      if (isLoginTwoFactorRequired()) {
        const code = typeof body.code === 'string' ? body.code.trim() : '';

        if (!code) {
          const sent = await issueLoginCode(user.id, user.email);
          if (!sent) {
            return serverError('تعذر إرسال كود التحقق الآن. حاول مرة أخرى بعد قليل.');
          }
          return NextResponse.json({
            requiresTwoFactor: true,
            email: user.email,
            message: 'أرسلنا كود تحقق إلى بريدك الإلكتروني. أدخل الكود لإكمال الدخول.',
            church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
          });
        }

        const validation = await verifyLoginCode(user.id, code);
        if (!validation.valid) {
          return NextResponse.json(
            {
              error: 'two_factor_invalid',
              message: validation.message ?? 'كود التحقق غير صحيح',
              requiresTwoFactor: true,
              email: user.email,
            },
            { status: 403 },
          );
        }
      }

      // The pending class leadership is completed only after the account has
      // passed the verified-mailbox gate; the helper only fills an empty slot
      // in the account's own church.
      try {
        await claimPendingClassLeadership(user.id);
      } catch (claimError) {
        console.warn('[login] leadership claim skipped:', claimError);
      }

      const { password: _pw, isActive: _active, ...safeUser } = user;

      const payload = {
        sub: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        tid: tenant.churchId,
      };
      const access = await getAccessContext(payload);
      const accessToken = await signAccessToken(payload);

      const refreshToken = await issueRefreshToken(user.id);

      const res = NextResponse.json({
        user: {
          ...safeUser,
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
    } catch (error) {
      console.error('Login error:', error);
      return serverError('حدث خطأ أثناء تسجيل الدخول');
    }
  }, { ignoreCookie: true });
}
