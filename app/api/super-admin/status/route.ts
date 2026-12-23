import { NextResponse } from 'next/server';
import { isSuperAdminSetupCompleted } from '@/src/server/super-admin/auth';
import {
  getSuperAdminBootstrapSecret,
  readSuperAdminSeedPasswordHash,
} from '@/src/server/super-admin/bootstrap';
import { getSuperAdminAuth, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';

export async function GET(req: Request) {
  const ip = getRequestIp(req);
  const limit = await rateLimitDurable(`super-admin-status:${ip}`, 60, 60);
  if (!limit.allowed) {
    return rateLimitedResponse(limit.retryAfterSeconds);
  }

  try {
    const isSetup = await isSuperAdminSetupCompleted();
    const auth = await getSuperAdminAuth(req);

    // Setup hints are only meaningful (and only revealed) while setup is still
    // pending. They never include secret values, only whether they are present.
    const setupRequired = !isSetup;
    const setupAvailable = setupRequired && getSuperAdminBootstrapSecret() !== null;
    const passwordPreconfigured =
      setupRequired && readSuperAdminSeedPasswordHash().state !== 'absent';

    const res = NextResponse.json(
      {
        setupRequired,
        setupAvailable,
        passwordPreconfigured,
        authenticated: auth.authenticated,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );

    return applySuperAdminRefreshCookies(res, auth.newTokens);
  } catch (error: unknown) {
    console.error('Super admin status check error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'فشل فحص حالة المدير العام', code: 'STATUS_CHECK_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
