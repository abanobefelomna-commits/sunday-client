import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  churchCodeSchemaReadiness,
  churchCodeUsageMigrationApplied,
  listChurchJoinCodes,
} from '@/src/server/super-admin/church-join-codes';

export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const [data, migrationApplied, readiness] = await Promise.all([
      listChurchJoinCodes(),
      churchCodeUsageMigrationApplied(),
      churchCodeSchemaReadiness(),
    ]);
    return applySuperAdminRefreshCookies(
      NextResponse.json(
        { data, migrationApplied, readiness },
        { headers: { 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache' } },
      ),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('List church join codes failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'تعذر جلب رموز الانضمام', code: 'LIST_JOIN_CODES_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
