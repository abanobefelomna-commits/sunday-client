import { NextResponse, after } from 'next/server';
import {
  authenticateSuperAdminPassword,
  consumeSuperAdminTotpStep,
  issueSuperAdminSession,
  isSuperAdminSetupCompleted,
  superAdminAccessCookieOptions,
  superAdminRefreshCookieOptions,
  superAdminSessionCookieOptions,
  SUPER_ADMIN_COOKIE_ACCESS,
  SUPER_ADMIN_COOKIE_REFRESH,
  SUPER_ADMIN_COOKIE_SESSION,
  checkSuperAdminAttemptLimit,
  recordSuperAdminFailedAttempt,
  clearSuperAdminFailedAttempts,
} from '@/src/server/super-admin/auth';
import {
  getRequestIp,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { isProduction } from '@/src/server/platform/config';
import { getSuperAdminTotpSecret, verifyTotpCode } from '@/src/server/super-admin/totp';
import { sendSuperAdminLoginAlert } from '@/src/server/email';

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const ip = getRequestIp(req);
  const limit = await rateLimitDurable(`super-admin-login:${ip}`, 5, 15 * 60); // 5 attempts per 15 mins
  if (!limit.allowed) {
    return rateLimitedResponse(limit.retryAfterSeconds);
  }

  const durableLimit = await checkSuperAdminAttemptLimit('login', ip);
  if (!durableLimit.allowed) {
    return rateLimitedResponse(durableLimit.retryAfterSeconds);
  }

  let body: { password?: unknown; totpCode?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { message: 'بيانات غير صالحة', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const isSetup = await isSuperAdminSetupCompleted();
  if (!isSetup) {
    return NextResponse.json(
      { message: 'يجب إعداد حساب المدير العام أولاً.', code: 'SETUP_REQUIRED' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const isValid = await authenticateSuperAdminPassword(body.password);
  if (!isValid) {
    await recordSuperAdminFailedAttempt('login', ip).catch(() => undefined);
    return NextResponse.json(
      { message: 'كلمة المرور غير صحيحة.', code: 'INVALID_CREDENTIALS' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const totpSecret = getSuperAdminTotpSecret();
  if (!totpSecret) {
    if (isProduction()) {
      // Fail closed: the control plane must not be reachable with a single
      // factor in production. The owner sets SUPER_ADMIN_TOTP_SECRET.
      return NextResponse.json(
        { message: 'المصادقة الثنائية غير مهيأة على الخادم.', code: 'TOTP_NOT_CONFIGURED' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  } else {
    const totp = verifyTotpCode({ secret: totpSecret, code: body.totpCode });
    if (!totp.ok) {
      await recordSuperAdminFailedAttempt('login', ip).catch(() => undefined);
      return NextResponse.json(
        { message: 'رمز المصادقة الثنائية غير صحيح.', code: 'INVALID_TOTP' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const consumed = await consumeSuperAdminTotpStep(totp.step).catch(() => false);
    if (!consumed) {
      await recordSuperAdminFailedAttempt('login', ip).catch(() => undefined);
      return NextResponse.json(
        { message: 'رمز المصادقة الثنائية مستخدم بالفعل. انتظر رمزًا جديدًا.', code: 'TOTP_REPLAYED' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  await clearSuperAdminFailedAttempts('login', ip).catch(() => undefined);

  try {
    const userAgent = req.headers.get('user-agent');
    const session = await issueSuperAdminSession({ ip, userAgent });

    after(async () => {
      try {
        await sendSuperAdminLoginAlert({ ip });
      } catch {
        // Alert delivery is best effort and must never affect login.
      }
    });

    const res = NextResponse.json(
      {
        success: true,
        message: 'تم تسجيل الدخول بنجاح.',
      },
      {
        headers: {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );

    res.cookies.set(SUPER_ADMIN_COOKIE_ACCESS, session.accessToken, superAdminAccessCookieOptions());
    res.cookies.set(SUPER_ADMIN_COOKIE_REFRESH, session.refreshToken, superAdminRefreshCookieOptions(session.expiresAt));
    res.cookies.set(SUPER_ADMIN_COOKIE_SESSION, '1', superAdminSessionCookieOptions());

    return res;
  } catch (error: unknown) {
    console.error('Super admin login session error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'فشل إنشاء جلسة الدخول', code: 'LOGIN_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
