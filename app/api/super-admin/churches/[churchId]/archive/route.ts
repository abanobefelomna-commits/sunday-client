import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  ChurchArchiveError,
  archiveChurch,
  describeChurchArchiveImpact,
} from '@/src/server/platform/church-archive';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

type RouteContext = { params: Promise<{ churchId: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

/**
 * What archiving this church would affect, and whether it is allowed right now.
 * Read-only; used by the confirmation dialog.
 */
export async function GET(req: Request, context: RouteContext) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { churchId } = await context.params;
  if (!UUID_PATTERN.test(churchId)) {
    return json({ message: 'معرّف الكنيسة غير صالح', code: 'INVALID_CHURCH_ID' }, 400);
  }

  try {
    const impact = await describeChurchArchiveImpact(churchId);
    return applySuperAdminRefreshCookies(json(impact), auth.newTokens);
  } catch (error: unknown) {
    if (error instanceof ChurchArchiveError) {
      return json({ message: error.message, code: error.code }, error.status);
    }
    console.error('Describe church archive impact failed:', error instanceof Error ? error.name : 'UnknownError');
    return json({ message: 'تعذر تحميل تفاصيل الحذف', code: 'CHURCH_ARCHIVE_IMPACT_FAILED' }, 500);
  }
}

/**
 * Safe, recoverable "delete": the church is archived, sign-in to it stops, and
 * its data is kept. The operator must type the exact church name.
 */
export async function POST(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { churchId } = await context.params;
  if (!UUID_PATTERN.test(churchId)) {
    return json({ message: 'معرّف الكنيسة غير صالح', code: 'INVALID_CHURCH_ID' }, 400);
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json({ message: 'بيانات الطلب غير صالحة', code: 'INVALID_REQUEST' }, 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return json({ message: 'بيانات الطلب غير صالحة', code: 'INVALID_REQUEST' }, 400);
  }
  const body = payload as { confirmName?: unknown; reason?: unknown };

  try {
    const result = await archiveChurch({
      churchId,
      confirmName: body.confirmName,
      reason: body.reason,
      actorId: auth.user?.sub ?? null,
      ip: getRequestIp(req),
    });
    return applySuperAdminRefreshCookies(json({ success: true, ...result }), auth.newTokens);
  } catch (error: unknown) {
    if (error instanceof ChurchArchiveError) {
      return json({ message: error.message, code: error.code }, error.status);
    }
    console.error('Archive church failed:', error instanceof Error ? error.name : 'UnknownError');
    return json({ message: 'تعذر حذف الكنيسة', code: 'CHURCH_ARCHIVE_FAILED' }, 500);
  }
}
