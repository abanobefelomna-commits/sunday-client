import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canReadAttendanceAudit,
  canReadServantAttendance,
  jsonResponse,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isIsoDate, isUuid, parsePagination } from '@/src/server/validation';

/**
 * Read the servant-attendance audit trail.
 *
 * Every create/update/delete/bulk-save writes an `audit_logs` row with the
 * acting user, the class, the meeting and the before/after values. Class
 * leaders do not receive this feed; church-wide managers and explicit
 * `audit.read` holders do.
 *
 * Class/date filters are applied against the JSON snapshots because the audit
 * table is shared by several modules and keeps entity snapshots instead of
 * typed attendance columns.
 */
async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    if (!canReadAttendanceAudit(access)) {
      return forbidden('سجل تعديلات تحضير الخدام غير متاح لهذا الحساب');
    }

    const tenantId = requireTenantContext().churchId;
    const { searchParams } = new URL(req.url);

    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    const dateFrom = isIsoDate(searchParams.get('dateFrom')) ? searchParams.get('dateFrom') : null;
    const dateTo = isIsoDate(searchParams.get('dateTo')) ? searchParams.get('dateTo') : null;
    const action = searchParams.get('action') || null;
    const { page, limit, offset } = parsePagination(searchParams, { limit: 50, maxLimit: 200 });

    if (classId && !canReadServantAttendance(access, classId)) {
      return forbidden('سجل تعديلات تحضير الخدام غير متاح لهذا الحساب');
    }

    const classFilter = classId;
    const actionFilter =
      action === 'create' || action === 'update' || action === 'delete'
        ? action
        : action && /^servant_attendance\.[a-z_]+$/.test(action)
          ? action
          : null;

    const params = [tenantId, classFilter, dateFrom, dateTo, actionFilter];
    const filterSql = `
       c."churchId" = $1
       AND c."deletedAt" IS NULL
       AND al."entityType" IN ('servant_attendance', 'servant_attendance_session')
       AND (
         $2::uuid IS NULL
         OR al."after"->>'classId' = $2::text
         OR al."before"->>'classId' = $2::text
       )
       AND (
         $3::date IS NULL
         OR COALESCE(al."after"->>'date', al."before"->>'date') >= $3::text
       )
       AND (
         $4::date IS NULL
         OR COALESCE(al."after"->>'date', al."before"->>'date') <= $4::text
       )
       AND ($5::text IS NULL
         OR al."action" = $5
         OR ($5 = 'create' AND al."action" LIKE '%.create')
         OR ($5 = 'update' AND al."action" LIKE '%.update')
         OR ($5 = 'delete' AND al."action" LIKE '%.delete')
       )`;

    const rows = await query<{
      id: string;
      actorId: string | null;
      actorName: string | null;
      action: string;
      entityType: string;
      entityId: string | null;
      before: unknown;
      after: unknown;
      ip: string | null;
      createdAt: Date;
      className: string | null;
      classId: string | null;
    }>(
      `SELECT al."id", al."actorId", u."name" AS "actorName", al."action",
              al."entityType", al."entityId", al."before", al."after", al."ip",
              al."createdAt",
              c."name" AS "className",
              COALESCE(al."after"->>'classId', al."before"->>'classId') AS "classId"
       FROM "audit_logs" al
       LEFT JOIN "users" u ON u."id" = al."actorId"
       LEFT JOIN "classes" c ON c."id" = CASE
         WHEN (al."after"->>'classId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           THEN (al."after"->>'classId')::uuid
         WHEN (al."before"->>'classId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           THEN (al."before"->>'classId')::uuid
         ELSE NULL
       END
       WHERE ${filterSql}
       ORDER BY al."createdAt" DESC
       LIMIT $6 OFFSET $7`,
      [...params, limit, offset],
    );

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "audit_logs" al
       LEFT JOIN "classes" c ON c."id" = CASE
         WHEN (al."after"->>'classId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           THEN (al."after"->>'classId')::uuid
         WHEN (al."before"->>'classId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           THEN (al."before"->>'classId')::uuid
         ELSE NULL
       END
       WHERE ${filterSql}`,
      params,
    );

    const total = countRow?.total ?? 0;

    return jsonResponse({
      data: rows.map((row) => {
        const after = (row.after ?? {}) as Record<string, unknown>;
        const before = (row.before ?? {}) as Record<string, unknown>;
        const records = Array.isArray(after.records) ? after.records : null;
        return {
          id: row.id,
          actorId: row.actorId,
          actorName: row.actorName,
          action: row.action,
          actionType: row.action.endsWith('.create')
            ? 'create'
            : row.action.endsWith('.delete')
              ? 'delete'
              : 'update',
          entityType: row.entityType,
          entityId: row.entityId,
          classId: row.classId,
          className: row.className,
          date: (after.date ?? before.date ?? null) as string | null,
          meetingKey: (after.meetingKey ?? before.meetingKey ?? null) as string | null,
          meetingTitle: (after.title ?? before.title ?? null) as string | null,
          serverId: (after.sessionId ?? before.sessionId ?? null) as string | null,
          summary: (after.summary ?? null) as Record<string, number> | null,
          changedCount: records ? records.length : null,
          before: row.before,
          after: row.after,
          ip: row.ip,
          createdAt: row.createdAt,
        };
      }),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (error: unknown) {
    console.error('Servant attendance audit error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب سجل تعديلات تحضير الخدام');
  }
}

export const GET = withTenant(GETHandler);
