import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { listArchivedChurches } from '@/src/server/platform/church-archive';

/** Archived ("deleted") churches that can still be restored. */
export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const data = await listArchivedChurches();
    return applySuperAdminRefreshCookies(
      NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('List archived churches failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'تعذر تحميل الكنائس المحذوفة', code: 'LIST_ARCHIVED_CHURCHES_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
