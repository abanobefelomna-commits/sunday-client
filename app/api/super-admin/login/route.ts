import { NextResponse, after } from 'next/server';
import {
  authenticateSuperAdminPassword,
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
import { recordPlatformAudit } from '@/src/server/platform/audit';
import { sendSuperAdminLoginAlert } from '@/src/server/email';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * Super Admin sign-in. The master password is the only credential; no extra
 * step follows it. Protection comes from Argon2id verification,
 * same-origin (CSRF) enforcement, per-IP and durable brute-force limits,
 * HttpOnly session cookies, and revocable server-side sessions.
 */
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

  let body: { password?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json(
      { message: 'بيانات غير صالحة', code: 'INVALID_REQUEST' },
      { status: 400, headers: NO_STORE },
    );
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    return NextResponse.json(
      { message: 'يرجى إدخال كلمة المرور.', code: 'PASSWORD_REQUIRED' },
      { status: 400, headers: NO_STORE },
    );
  }

  const isSetup = await isSuperAdminSetupCompleted();
  if (!isSetup) {
    return NextResponse.json(
      { message: 'يجب إعداد حساب المدير العام أولاً.', code: 'SETUP_REQUIRED' },
      { status: 400, headers: NO_STORE },
    );
  }

  const isValid = await authenticateSuperAdminPassword(body.password);
  if (!isValid) {
    await recordSuperAdminFailedAttempt('login', ip).catch(() => undefined);
    // The audit entry stores only the hashed IP and a reason, never the password.
    await recordPlatformAudit({
      actorType: 'public',
      action: 'super_admin.login_failed',
      entityType: 'super_admin',
      ip,
      after: { reason: 'invalid_credentials' },
    });
    return NextResponse.json(
      { message: 'كلمة المرور غير صحيحة.', code: 'INVALID_CREDENTIALS' },
      { status: 401, headers: NO_STORE },
    );
  }

  await clearSuperAdminFailedAttempts('login', ip).catch(() => undefined);

  try {
    const userAgent = req.headers.get('user-agent');
    const session = await issueSuperAdminSession({ ip, userAgent });

    await recordPlatformAudit({
      actorType: 'platform_admin',
      action: 'super_admin.login_succeeded',
      entityType: 'super_admin',
      ip,
    });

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
          ...NO_STORE,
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
      { status: 500, headers: NO_STORE },
    );
  }
}
