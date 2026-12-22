import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  getAuthUser,
  getAccessContext,
  canReadClass,
  canWriteClass,
  readScopeClassIds,
  forbiddenServiceSelection,
  jsonResponse,
  badRequest,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isIsoDate, isUuid, oneOf, todayIso, ATTENDANCE_STATUSES } from '@/src/server/validation';
import { recordAudit, requestIp } from '@/src/server/audit';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const scopeIds = readScopeClassIds(access);
    if (scopeIds !== null && scopeIds.length === 0) {
      return jsonResponse({ data: [], total: 0, meta: { total: 0, page: 1, limit: 50, totalPages: 0 } });
    }

    const { searchParams } = new URL(req.url);
    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    const childId = isUuid(searchParams.get('childId')) ? searchParams.get('childId') : null;
    const date = searchParams.get('date') || null;
    const dateFrom = searchParams.get('dateFrom') || null;
    const dateTo = searchParams.get('dateTo') || null;
    const status = oneOf(searchParams.get('status'), ATTENDANCE_STATUSES);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, Math.min(500, parseInt(searchParams.get('limit') || '50', 10)));
    const offset = (page - 1) * limit;

    if (classId && !canReadClass(access, classId)) return forbidden();

    const rows = await query<{
      id: string;
      childId: string;
      classId: string;
      date: string;
      status: string;
      notes: string | null;
      recordedBy: string | null;
      recordedByName: string | null;
      updatedBy: string | null;
      sessionId: string | null;
      childName: string | null;
      className: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `SELECT
         a."id", a."childId", a."classId", a."date"::text AS "date",
         a."status"::text AS "status", a."notes", a."recordedBy",
         u."name" AS "recordedByName", a."updatedBy",
         a."sessionId", a."createdAt", a."updatedAt",
         c."name" AS "childName", cls."name" AS "className"
       FROM "attendance" a
       JOIN "children" c ON c."id" = a."childId"
       LEFT JOIN "classes" cls ON cls."id" = a."classId"
       LEFT JOIN "users" u ON u."id" = a."recordedBy"
       WHERE c."deletedAt" IS NULL
         AND ($1::uuid IS NULL OR a."classId" = $1)
         AND ($2::uuid IS NULL OR a."childId" = $2)
         AND ($3::date IS NULL OR a."date" = $3)
         AND ($4::date IS NULL OR a."date" >= $4)
         AND ($5::date IS NULL OR a."date" <= $5)
         AND ($6::text IS NULL OR a."status"::text = $6)
         AND ($7::uuid[] IS NULL OR a."classId" = ANY($7::uuid[]))
       ORDER BY a."date" DESC, c."name" ASC
       LIMIT $8 OFFSET $9`,
      [classId, childId, date, dateFrom, dateTo, status, scopeIds, limit, offset],
    );

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "attendance" a
       JOIN "children" c ON c."id" = a."childId"
       WHERE c."deletedAt" IS NULL
         AND ($1::uuid IS NULL OR a."classId" = $1)
         AND ($2::uuid IS NULL OR a."childId" = $2)
         AND ($3::date IS NULL OR a."date" = $3)
         AND ($4::date IS NULL OR a."date" >= $4)
         AND ($5::date IS NULL OR a."date" <= $5)
         AND ($6::text IS NULL OR a."status"::text = $6)
         AND ($7::uuid[] IS NULL OR a."classId" = ANY($7::uuid[]))`,
      [classId, childId, date, dateFrom, dateTo, status, scopeIds],
    );

    const total = countRow?.total || 0;

    const data = rows.map((r) => ({
      id: r.id,
      childId: r.childId,
      classId: r.classId,
      sessionId: r.sessionId,
      date: r.date,
      status: r.status,
      notes: r.notes,
      recordedBy: r.recordedBy,
      recordedByName: r.recordedByName ?? null,
      updatedBy: r.updatedBy,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      child: { id: r.childId, name: r.childName },
      class: { id: r.classId, name: r.className },
    }));

    return jsonResponse({
      data,
      total,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (error: unknown) {
    console.error('Get attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب سجلات الحضور');
  }
}

export const GET = withTenant(GETHandler);

/**
 * Clear a recorded attendance status. The same class-write authorization and
 * audit trail apply as for marking, so a second tap cannot bypass permissions.
 */
async function DELETEHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;

    const { searchParams } = new URL(req.url);
    const classId = searchParams.get('classId');
    const childId = searchParams.get('childId');
    const date = searchParams.get('date');
    if (!isUuid(classId)) return badRequest('معرّف الفصل غير صالح');
    if (!isUuid(childId)) return badRequest('معرّف الطفل غير صالح');
    if (!isIsoDate(date)) return badRequest('التاريخ غير صالح');
    if (date > todayIso()) return badRequest('لا يمكن تعديل حضور بتاريخ مستقبلي');
    if (!canWriteClass(access, classId)) return forbidden();

    const cleared = await queryOne<{ id: string }>(
      `DELETE FROM "attendance"
       WHERE "childId" = $1 AND "classId" = $2 AND "date" = $3
       RETURNING "id"`,
      [childId, classId, date],
    );

    await recordAudit({
      actorId: access.userId,
      action: 'attendance.clear',
      entityType: 'attendance',
      entityId: cleared?.id ?? null,
      before: cleared ? { classId, childId, date } : null,
      after: { classId, childId, date, cleared: Boolean(cleared) },
      ip: requestIp(req),
    });

    return jsonResponse({ cleared: Boolean(cleared), classId, childId, date });
  } catch (error: unknown) {
    console.error('Clear attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل إلغاء تسجيل الحضور');
  }
}

export const DELETE = withTenant(DELETEHandler);
