import { NextResponse } from 'next/server';
import {
  clearSuperAdminFailedAttempts,
  checkSuperAdminAttemptLimit,
  recordSuperAdminFailedAttempt,
  resetSuperAdminPassword,
  validateSuperAdminPassword,
  SUPER_ADMIN_COOKIE_ACCESS,
  SUPER_ADMIN_COOKIE_REFRESH,
  SUPER_ADMIN_COOKIE_SESSION,
  clearSuperAdminCookieOptions,
} from '@/src/server/super-admin/auth';
import {
  getRequestIp,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';

const INVALID_RECOVERY_MESSAGE =
  'The recovery link is invalid, expired, or has already been used.';

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const ip = getRequestIp(req);
  const limit = await rateLimitDurable(`super-admin-recovery:${ip}`, 5, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const durableLimit = await checkSuperAdminAttemptLimit('recovery', ip);
  if (!durableLimit.allowed) {
    return rateLimitedResponse(durableLimit.retryAfterSeconds);
  }

  let body: { token?: unknown; newPassword?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { message: 'بيانات غير صالحة.', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (typeof body.newPassword !== 'string') {
    return NextResponse.json(
      { message: 'كلمة المرور الجديدة مطلوبة.', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const passwordIssue = validateSuperAdminPassword(body.newPassword);
  if (passwordIssue) {
    return NextResponse.json(
      {
        message: 'The new password does not meet the Super Admin password policy.',
        code: 'PASSWORD_TOO_WEAK',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const recovered = await resetSuperAdminPassword(body.token, body.newPassword);
    if (!recovered) {
      await recordSuperAdminFailedAttempt('recovery', ip);
      return NextResponse.json(
        { message: INVALID_RECOVERY_MESSAGE, code: 'INVALID_RECOVERY_TOKEN' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    await clearSuperAdminFailedAttempts('recovery', ip).catch(() => undefined);
    const res = NextResponse.json(
      {
        success: true,
        message: 'تم تغيير كلمة المرور. سجّل الدخول من جديد.',
      },
      { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
    );
    for (const cookie of [
      SUPER_ADMIN_COOKIE_ACCESS,
      SUPER_ADMIN_COOKIE_REFRESH,
      SUPER_ADMIN_COOKIE_SESSION,
    ]) {
      res.cookies.set(cookie, '', clearSuperAdminCookieOptions());
    }
    return res;
  } catch (error) {
    console.error(
      'Super Admin recovery failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json(
      { message: 'تعذر إكمال استعادة كلمة المرور.', code: 'RECOVERY_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
