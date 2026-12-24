import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { requireSameOrigin } from '@/src/server/security';

/**
 * Retired endpoint.
 *
 * Every church now has Sunday school, preparatory and secondary prepared
 * automatically (tenant migration 026 and tenant provisioning), so services are
 * no longer activated or paused from the Super Admin dashboard.
 *
 * The route stays as a tombstone, still behind Super Admin authentication, so
 * an old dashboard tab or script receives a clear 410 instead of silently
 * changing service state.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  // A session rotated by the guard must be persisted even on this tombstone,
  // otherwise the next request would sign the Super Admin out.
  return applySuperAdminRefreshCookies(
    NextResponse.json(
      {
        message: 'تم إلغاء تفعيل الخدمات يدويًا: كل كنيسة تحتوي تلقائيًا على مدارس الأحد والإعدادي والثانوي.',
        code: 'SERVICE_ACTIVATION_RETIRED',
      },
      { status: 410, headers: { 'Cache-Control': 'no-store' } },
    ),
    auth.newTokens,
  );
}
