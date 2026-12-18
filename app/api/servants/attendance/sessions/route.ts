import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canReadServantAttendance,
  canWriteServantAttendance,
  servantAttendanceClassScope,
  jsonResponse,
  forbidden,
  unauthorized,
  serverError,
  badRequest,
  notFound,
} from '@/src/server/middleware';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  ensureAttendanceSession,
  ensureServantAttendanceSchema,
  normalizeMeetingKey,
} from '@/src/server/servant-attendance';
import { isIsoDate, isUuid } from '@/src/server/validation';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    await ensureServantAttendanceSchema(tenantId);
    const { searchParams } = new URL(req.url);

    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    const sessionId = isUuid(searchParams.get('sessionId')) ? searchParams.get('sessionId') : null;
    const date = isIsoDate(searchParams.get('date')) ? searchParams.get('date') : null;
    const dateFrom = isIsoDate(searchParams.get('dateFrom')) ? searchParams.get('dateFrom') : null;
    const dateTo = isIsoDate(searchParams.get('dateTo')) ? searchParams.get('dateTo') : null;

    const scopeIds = servantAttendanceClassScope(access);
    if (scopeIds !== null && scopeIds.length === 0) {
      return jsonResponse({ data: [], meta: { total: 0 } });
    }
    if (classId && !canReadServantAttendance(access, classId)) {
      return forbidden('عرض اجتماعات تحضير الخدام غير متاح لهذا الحساب');
    }

    const rows = await query<{
      id: string;
      classId: string;
      date: string;
      meetingKey: string;
      title: string | null;
      notes: string | null;
      className: string | null;
      leaderName: string | null;
      createdByName: string | null;
      updatedByName: string | null;
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `SELECT s."id", s."classId", s."date"::text AS "date", s."meetingKey",
              s."title", s."notes", s."createdAt", s."updatedAt",
              c."name" AS "className", ls."name" AS "leaderName",
              cu."name" AS "createdByName", uu."name" AS "updatedByName",
              COUNT(a."id")::int AS total,
              COUNT(a."id") FILTER (WHERE a."status" = 'present')::int AS present,
              COUNT(a."id") FILTER (WHERE a."status" = 'absent')::int AS absent,
              COUNT(a."id") FILTER (WHERE a."status" = 'late')::int AS late,
              COUNT(a."id") FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "servant_attendance_sessions" s
       JOIN "classes" c ON c."id" = s."classId" AND c."deletedAt" IS NULL
       LEFT JOIN "servants" ls ON ls."id" = c."leadServantId"
       LEFT JOIN "users" cu ON cu."id" = s."createdBy"
       LEFT JOIN "users" uu ON uu."id" = s."updatedBy"
       LEFT JOIN "servant_attendance" a ON a."sessionId" = s."id"
       WHERE s."churchId" = $1
         AND c."churchId" = $1
         AND ($2::uuid IS NULL OR s."classId" = $2)
         AND ($3::uuid IS NULL OR s."id" = $3)
         AND ($4::date IS NULL OR s."date" = $4)
         AND ($5::date IS NULL OR s."date" >= $5)
         AND ($6::date IS NULL OR s."date" <= $6)
         AND ($7::uuid[] IS NULL OR s."classId" = ANY($7::uuid[]))
       GROUP BY s."id", c."name", ls."name", cu."name", uu."name"
       ORDER BY s."date" DESC, s."meetingKey" ASC, c."name" ASC
       LIMIT 200`,
      [tenantId, classId, sessionId, date, dateFrom, dateTo, scopeIds],
    );

    return jsonResponse({
      data: rows.map((row) => ({
        ...row,
        rate:
          row.total > 0
            ? Math.round(((row.present + row.late) / row.total) * 1000) / 10
            : null,
      })),
      meta: { total: rows.length },
    });
  } catch (error: unknown) {
    console.error('Get servant attendance sessions error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب اجتماعات تحضير الخدام');
  }
}

async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    await ensureServantAttendanceSchema(tenantId);

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات الاجتماع غير صالحة');
    }

    const classId = body.classId;
    const date = body.date;
    const meetingKey = normalizeMeetingKey(body.meetingKey);
    if (!isUuid(classId)) return badRequest('معرّف الفصل غير صالح');
    if (!isIsoDate(date)) return badRequest('التاريخ غير صالح');
    if (!meetingKey) return badRequest('معرّف الاجتماع غير صالح');

    const classRow = await queryOne<{ id: string }>(
      `SELECT "id" FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL
       LIMIT 1`,
      [classId, tenantId],
    );
    if (!classRow) return notFound('الفصل غير موجود');
    if (!canWriteServantAttendance(access, classId)) {
      return forbidden('إنشاء اجتماع تحضير متاح لقائد الفصل والمسؤول العام والكاهن فقط');
    }

    const session = await ensureAttendanceSession({
      churchId: tenantId,
      classId,
      date,
      meetingKey,
      title: body.title as string | undefined,
      notes: body.notes as string | undefined,
      actorId: auth.sub,
    });

    await recordAudit({
      actorId: access.userId,
      action: 'servant_attendance.session_create',
      entityType: 'servant_attendance_session',
      entityId: session.id,
      after: {
        classId,
        date,
        meetingKey,
        title: session.title,
        notes: session.notes,
      },
      ip: requestIp(req),
    });

    return jsonResponse(session, 201);
  } catch (error: unknown) {
    console.error('Create servant attendance session error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر إنشاء اجتماع التحضير');
  }
}

async function DELETEHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    await ensureServantAttendanceSchema(tenantId);
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!isUuid(id)) return badRequest('معرّف الاجتماع غير صالح');

    const existing = await queryOne<{
      id: string;
      classId: string;
      date: string;
      meetingKey: string;
      title: string | null;
      notes: string | null;
    }>(
      `SELECT "id", "classId", "date"::text AS "date", "meetingKey", "title", "notes"
       FROM "servant_attendance_sessions"
       WHERE "id" = $1 AND "churchId" = $2
       LIMIT 1`,
      [id, tenantId],
    );
    if (!existing) return notFound('الاجتماع غير موجود');
    if (!canWriteServantAttendance(access, existing.classId)) {
      return forbidden('حذف اجتماع التحضير متاح لقائد الفصل والمسؤول العام والكاهن فقط');
    }

    await query(`DELETE FROM "servant_attendance_sessions" WHERE "id" = $1`, [id]);
    await recordAudit({
      actorId: access.userId,
      action: 'servant_attendance.session_delete',
      entityType: 'servant_attendance_session',
      entityId: id,
      before: existing,
      ip: requestIp(req),
    });

    return jsonResponse({ message: 'تم حذف اجتماع التحضير' });
  } catch (error: unknown) {
    console.error('Delete servant attendance session error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر حذف اجتماع التحضير');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
export const DELETE = withTenant(DELETEHandler);
