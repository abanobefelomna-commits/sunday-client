import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { platformQuery } from '@/src/server/platform/db';

export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const data = await platformQuery<{
      churchId: string;
      churchName: string;
      churchSlug: string;
      createdAt: Date;
    }>(
      `SELECT c."id" AS "churchId", c."name" AS "churchName",
              c."slug" AS "churchSlug", a."createdAt"
       FROM "platform_audit_logs" a
       JOIN "churches" c ON c."id" = a."entityId"
       WHERE a."action" = 'church_membership_code.generated'
         AND a."createdAt" >= now() - interval '30 days'
       ORDER BY a."createdAt" DESC
       LIMIT 20`,
    );
    const response = NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
    return applySuperAdminRefreshCookies(response, auth.newTokens);
  } catch (error) {
    console.error('List membership code events failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'تعذر تحميل تنبيهات أكواد العضوية', code: 'MEMBERSHIP_CODE_EVENTS_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
