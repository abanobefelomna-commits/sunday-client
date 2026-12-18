import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canReadServantAttendance,
  canWriteServantAttendance,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isUuid } from '@/src/server/validation';

/**
 * Roster for the servant-attendance screen.
 *
 * The general attendance/list endpoints answer with records, not the complete
 * class roster, and `/api/servants` keeps its legacy scoping. This endpoint
 * resolves the class inside the caller's church and returns exactly the
 * servants assigned to it, after applying the attendance read rule.
 */
async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    const { searchParams } = new URL(req.url);
    const classId = searchParams.get('classId');

    if (!isUuid(classId)) return badRequest('معرّف الفصل غير صالح');
    if (!canReadServantAttendance(access, classId)) {
      return forbidden('تحضير الخدام متاح لقائد الفصل والمسؤول العام والكاهن فقط');
    }

    const classRow = await queryOne<{
      id: string;
      name: string;
      grade: string;
      leadServantId: string | null;
      leaderName: string | null;
    }>(
      `SELECT c."id", c."name", c."grade", c."leadServantId", ls."name" AS "leaderName"
       FROM "classes" c
       LEFT JOIN "servants" ls ON ls."id" = c."leadServantId"
       WHERE c."id" = $1 AND c."churchId" = $2 AND c."deletedAt" IS NULL
       LIMIT 1`,
      [classId, tenantId],
    );
    if (!classRow) return notFound('الفصل غير موجود');

    const servants = await query<{
      id: string;
      name: string;
      role: string;
      avatar: string | null;
    }>(
      `SELECT s."id", s."name", s."role"::text AS "role", s."avatar"
       FROM "servants_classes" sc
       JOIN "servants" s ON s."id" = sc."servantsId"
       JOIN "classes" c ON c."id" = sc."classesId"
       WHERE sc."classesId" = $1 AND c."churchId" = $2 AND c."deletedAt" IS NULL
       ORDER BY (s."id" = c."leadServantId") DESC, s."name" ASC`,
      [classId, tenantId],
    );

    return jsonResponse({
      class: classRow,
      data: servants,
      writable: canWriteServantAttendance(access, classId),
    });
  } catch (error: unknown) {
    console.error('Servant attendance roster error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب قائمة خدام الفصل');
  }
}

export const GET = withTenant(GETHandler);
