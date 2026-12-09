import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { getSuperAdminDashboardStats } from '@/src/server/super-admin/dashboard-stats';

const NO_STORE = { 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache' };

export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    return applySuperAdminRefreshCookies(
      NextResponse.json({ data: await getSuperAdminDashboardStats() }, { headers: NO_STORE }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Super Admin dashboard statistics failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { code: 'DASHBOARD_STATS_FAILED' },
      { status: 503, headers: NO_STORE },
    );
  }
}
