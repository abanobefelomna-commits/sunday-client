import { NextResponse } from 'next/server';
import {
  setupSuperAdmin,
  setupSuperAdminFromHash,
  isSuperAdminSetupCompleted,
  SuperAdminError,
  checkSuperAdminAttemptLimit,
  recordSuperAdminFailedAttempt,
  clearSuperAdminFailedAttempts,
} from '@/src/server/super-admin/auth';
import {
  checkSuperAdminBootstrapSecret,
  readSuperAdminSeedPasswordHash,
} from '@/src/server/super-admin/bootstrap';
import {
  getRequestIp,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * One-time Super Admin bootstrap.
 *
 * - Disabled entirely unless SUPER_ADMIN_BOOTSTRAP_SECRET is configured.
 * - Requires the caller to present that secret (constant-time comparison).
 * - Never creates a second account: once the singleton credential exists the
 *   endpoint answers 409 regardless of what is sent.
 * - Does not sign anyone in. The operator signs in afterwards with the password.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const ip = getRequestIp(req);
  const limit = await rateLimitDurable(`super-admin-setup:${ip}`, 5, 15 * 60); // 5 attempts per 15 minutes
  if (!limit.allowed) {
    return rateLimitedResponse(limit.retryAfterSeconds);
  }

  const durableLimit = await checkSuperAdminAttemptLimit('setup', ip);
  if (!durableLimit.allowed) {
    return rateLimitedResponse(durableLimit.retryAfterSeconds);
  }

  let body: { bootstrapSecret?: unknown; password?: unknown; confirmPassword?: unknown } | null;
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

  try {
    if (await isSuperAdminSetupCompleted()) {
      return NextResponse.json(
        {
          message: 'تم إعداد حساب المدير العام مسبقاً. لا يمكن تكرار الإعداد الأولي.',
          code: 'SETUP_ALREADY_COMPLETED',
        },
        { status: 409, headers: NO_STORE },
      );
    }

    const secretCheck = checkSuperAdminBootstrapSecret(body.bootstrapSecret);
    if (secretCheck === 'not_configured') {
      return NextResponse.json(
        {
          message: 'الإعداد الأولي غير مفعّل على الخادم. يجب على مشغّل الخادم تفعيله أولاً.',
          code: 'SETUP_DISABLED',
        },
        { status: 503, headers: NO_STORE },
      );
    }
    if (secretCheck === 'invalid') {
      await recordSuperAdminFailedAttempt('setup', ip).catch(() => undefined);
      return NextResponse.json(
        { message: 'رمز الإعداد الأولي غير صحيح.', code: 'INVALID_BOOTSTRAP_SECRET' },
        { status: 403, headers: NO_STORE },
      );
    }

    const seed = readSuperAdminSeedPasswordHash();
    if (seed.state === 'invalid') {
      return NextResponse.json(
        { message: 'إعداد كلمة المرور على الخادم غير صالح.', code: 'SEED_PASSWORD_HASH_INVALID' },
        { status: 503, headers: NO_STORE },
      );
    }

    if (seed.state === 'valid') {
      await setupSuperAdminFromHash(seed.hash, ip);
    } else {
      await setupSuperAdmin(body.password, body.confirmPassword, ip);
    }
    await clearSuperAdminFailedAttempts('setup', ip).catch(() => undefined);

    return NextResponse.json(
      {
        success: true,
        message: 'تم إنشاء حساب المدير العام. سجّل الدخول الآن بكلمة المرور.',
      },
      {
        headers: {
          ...NO_STORE,
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  } catch (error: unknown) {
    if (error instanceof SuperAdminError) {
      if (error.code !== 'SETUP_ALREADY_COMPLETED' && error.status < 500) {
        await recordSuperAdminFailedAttempt('setup', ip).catch(() => undefined);
      }
      return NextResponse.json(
        { message: error.message, code: error.code },
        { status: error.status, headers: NO_STORE },
      );
    }

    console.error('Super admin setup error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'فشل إعداد حساب المدير العام', code: 'SETUP_FAILED' },
      { status: 500, headers: NO_STORE },
    );
  }
}
