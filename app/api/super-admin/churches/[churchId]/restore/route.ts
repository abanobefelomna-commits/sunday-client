import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { ChurchArchiveError, restoreArchivedChurch } from '@/src/server/platform/church-archive';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

type RouteContext = { params: Promise<{ churchId: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

/** Restore a church that was archived from the Super Admin dashboard. */
export async function POST(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { churchId } = await context.params;
  if (!UUID_PATTERN.test(churchId)) {
    return json({ message: 'معرّف الكنيسة غير صالح', code: 'INVALID_CHURCH_ID' }, 400);
  }

  try {
    const result = await restoreArchivedChurch({
      churchId,
      actorId: auth.user?.sub ?? null,
      ip: getRequestIp(req),
    });
    return applySuperAdminRefreshCookies(json({ success: true, ...result }), auth.newTokens);
  } catch (error: unknown) {
    if (error instanceof ChurchArchiveError) {
      return json({ message: error.message, code: error.code }, error.status);
    }
    console.error('Restore church failed:', error instanceof Error ? error.name : 'UnknownError');
    return json({ message: 'تعذرت استعادة الكنيسة', code: 'CHURCH_RESTORE_FAILED' }, 500);
  }
}
