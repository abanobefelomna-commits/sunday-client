import { withTenant } from '@/src/server/tenant/route';
import { query } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  servantAttendanceClassScope,
  jsonResponse,
  unauthorized,
  serverError,
} from '@/src/server/middleware';

/**
 * Class leaders available to the attendance filters. Only leaders of classes
 * inside the caller's church and class scope are returned, so the filter can
 * never reveal another church's leadership roster.
 */
async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    const scopeIds = servantAttendanceClassScope(access);

    if (scopeIds !== null && scopeIds.length === 0) {
      return jsonResponse({ data: [] });
    }

    const rows = await query<{
      id: string;
      name: string;
      classId: string;
      className: string;
    }>(
      `SELECT DISTINCT ls."id", ls."name", c."id" AS "classId", c."name" AS "className"
       FROM "classes" c
       JOIN "servants" ls ON ls."id" = c."leadServantId"
       WHERE c."churchId" = $1
         AND c."deletedAt" IS NULL
         AND ($2::uuid[] IS NULL OR c."id" = ANY($2::uuid[]))
       ORDER BY ls."name" ASC`,
      [tenantId, scopeIds],
    );

    return jsonResponse({ data: rows });
  } catch (error: unknown) {
    console.error('Servant attendance leaders error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب قادة الفصول');
  }
}

export const GET = withTenant(GETHandler);
