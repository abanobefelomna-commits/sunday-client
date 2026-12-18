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
  conflict,
  notFound,
} from '@/src/server/middleware';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  ensureAttendanceSession,
  ensureServantAttendanceSchema,
  normalizeMeetingKey,
} from '@/src/server/servant-attendance';
import { serviceTypeOf } from '@/src/server/service-places';
import {
  isUuid,
  isIsoDate,
  oneOf,
  parsePagination,
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
} from '@/src/server/validation';

const ATTENDANCE_DENIED =
  'تحضير الخدام متاح لقائد الفصل والمسؤول العام والكاهن فقط';

async function classInChurch(classId: string, churchId: string) {
  return queryOne<{ id: string; name: string; leadServantId: string | null }>(
    `SELECT "id", "name", "leadServantId"
     FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL
     LIMIT 1`,
    [classId, churchId],
  );
}

async function servantBelongsToClass(servantId: string, classId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `SELECT 1 AS "id"
     FROM "servants_classes"
     WHERE "servantsId" = $1 AND "classesId" = $2
     LIMIT 1`,
    [servantId, classId],
  );
  return !!row;
}

async function loadAttendanceRow(id: string, churchId: string) {
  return queryOne<{
    id: string;
    servantId: string;
    classId: string;
    sessionId: string | null;
    date: string;
    status: string;
    notes: string | null;
    recordedBy: string | null;
    updatedBy: string | null;
  }>(
    `SELECT a."id", a."servantId", a."classId", a."sessionId",
            a."date"::text AS "date", a."status"::text AS "status", a."notes",
            a."recordedBy", a."updatedBy"
     FROM "servant_attendance" a
     JOIN "classes" c ON c."id" = a."classId"
     WHERE a."id" = $1 AND c."churchId" = $2 AND c."deletedAt" IS NULL
     LIMIT 1`,
    [id, churchId],
  );
}

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    await ensureServantAttendanceSchema(tenantId);
    const { searchParams } = new URL(req.url);

    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    const servantId = isUuid(searchParams.get('servantId')) ? searchParams.get('servantId') : null;
    const leaderId = isUuid(searchParams.get('leaderId')) ? searchParams.get('leaderId') : null;
    const sessionId = isUuid(searchParams.get('sessionId')) ? searchParams.get('sessionId') : null;
    const date = isIsoDate(searchParams.get('date')) ? searchParams.get('date') : null;
    const dateFrom = isIsoDate(searchParams.get('dateFrom')) ? searchParams.get('dateFrom') : null;
    const dateTo = isIsoDate(searchParams.get('dateTo')) ? searchParams.get('dateTo') : null;
    const status = oneOf(searchParams.get('status'), ATTENDANCE_STATUSES);
    const rawMeetingKey = searchParams.get('meetingKey');
    const meetingKey = rawMeetingKey ? normalizeMeetingKey(rawMeetingKey) : null;
    const serviceType = oneOf(searchParams.get('serviceType'), ['class', 'general'] as const);
    const { page, limit, offset } = parsePagination(searchParams, { limit: 50, maxLimit: 200 });

    const scopeIds = servantAttendanceClassScope(access);
    if (scopeIds !== null && scopeIds.length === 0) {
      return jsonResponse({
        data: [],
        total: 0,
        summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0 },
        byServant: [],
        meta: { total: 0, page: 1, limit, totalPages: 0 },
      });
    }

    if (classId && !canReadServantAttendance(access, classId)) {
      return forbidden(ATTENDANCE_DENIED);
    }

    const filters = [
      tenantId,
      classId,
      servantId,
      leaderId,
      sessionId,
      date,
      dateFrom,
      dateTo,
      status,
      meetingKey,
      scopeIds,
      serviceType,
    ];

    const filterSql = `
       a."churchId" = $1
       AND c."deletedAt" IS NULL
       AND ($2::uuid IS NULL OR a."classId" = $2)
       AND ($3::uuid IS NULL OR a."servantId" = $3)
       AND ($4::uuid IS NULL OR c."leadServantId" = $4)
       AND ($5::uuid IS NULL OR a."sessionId" = $5)
       AND ($6::date IS NULL OR a."date" = $6)
       AND ($7::date IS NULL OR a."date" >= $7)
       AND ($8::date IS NULL OR a."date" <= $8)
       AND ($9::text IS NULL OR a."status"::text = $9)
       AND ($10::text IS NULL OR ses."meetingKey" = $10)
       AND ($11::uuid[] IS NULL OR a."classId" = ANY($11::uuid[]))
       AND ($12::text IS NULL
         OR ($12 = 'general' AND c."grade"::text = 'general')
         OR ($12 = 'class' AND c."grade"::text <> 'general'))`;

    const rows = await query<{
      id: string;
      servantId: string;
      classId: string;
      sessionId: string | null;
      date: string;
      status: AttendanceStatus;
      notes: string | null;
      recordedBy: string | null;
      updatedBy: string | null;
      servantName: string | null;
      servantRole: string | null;
      className: string | null;
      classGrade: string | null;
      leaderName: string | null;
      recordedByName: string | null;
      updatedByName: string | null;
      meetingKey: string | null;
      meetingTitle: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `SELECT
         a."id", a."servantId", a."classId", a."sessionId",
         a."date"::text AS "date", a."status"::text AS "status", a."notes",
         a."recordedBy", a."updatedBy", a."createdAt", a."updatedAt",
         s."name" AS "servantName", s."role"::text AS "servantRole",
         c."name" AS "className", c."grade"::text AS "classGrade", ls."name" AS "leaderName",
         ru."name" AS "recordedByName", uu."name" AS "updatedByName",
         ses."meetingKey", ses."title" AS "meetingTitle"
       FROM "servant_attendance" a
       JOIN "servants" s ON s."id" = a."servantId"
       JOIN "classes" c ON c."id" = a."classId"
       LEFT JOIN "servants" ls ON ls."id" = c."leadServantId"
       LEFT JOIN "users" ru ON ru."id" = a."recordedBy"
       LEFT JOIN "users" uu ON uu."id" = a."updatedBy"
       LEFT JOIN "servant_attendance_sessions" ses ON ses."id" = a."sessionId"
       WHERE ${filterSql}
       ORDER BY a."date" DESC, ses."meetingKey" ASC, c."name" ASC, s."name" ASC
       LIMIT $13 OFFSET $14`,
      [...filters, limit, offset],
    );

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "servant_attendance" a
       JOIN "classes" c ON c."id" = a."classId"
       LEFT JOIN "servant_attendance_sessions" ses ON ses."id" = a."sessionId"
       WHERE ${filterSql}`,
      filters,
    );

    const summaryRow = await queryOne<{
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
    }>(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE a."status" = 'present')::int AS present,
         COUNT(*) FILTER (WHERE a."status" = 'absent')::int AS absent,
         COUNT(*) FILTER (WHERE a."status" = 'late')::int AS late,
         COUNT(*) FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "servant_attendance" a
       JOIN "classes" c ON c."id" = a."classId"
       LEFT JOIN "servant_attendance_sessions" ses ON ses."id" = a."sessionId"
       WHERE ${filterSql}`,
      filters,
    );

    const byServant = await query<{
      servantId: string;
      servantName: string;
      className: string | null;
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
    }>(
      `SELECT
         a."servantId",
         s."name" AS "servantName",
         MIN(c."name") AS "className",
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE a."status" = 'present')::int AS present,
         COUNT(*) FILTER (WHERE a."status" = 'absent')::int AS absent,
         COUNT(*) FILTER (WHERE a."status" = 'late')::int AS late,
         COUNT(*) FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "servant_attendance" a
       JOIN "servants" s ON s."id" = a."servantId"
       JOIN "classes" c ON c."id" = a."classId"
       LEFT JOIN "servant_attendance_sessions" ses ON ses."id" = a."sessionId"
       WHERE ${filterSql}
       GROUP BY a."servantId", s."name"
       ORDER BY s."name" ASC`,
      filters,
    );

    const total = countRow?.total ?? 0;

    return jsonResponse({
      data: rows.map((row) => ({
        id: row.id,
        servantId: row.servantId,
        classId: row.classId,
        sessionId: row.sessionId,
        date: row.date,
        status: row.status,
        notes: row.notes,
        recordedBy: row.recordedBy,
        updatedBy: row.updatedBy,
        recordedByName: row.recordedByName,
        updatedByName: row.updatedByName,
        meetingKey: row.meetingKey,
        meetingTitle: row.meetingTitle,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        servant: { id: row.servantId, name: row.servantName, role: row.servantRole },
        class: {
          id: row.classId,
          name: row.className,
          grade: row.classGrade,
          leaderName: row.leaderName,
        },
        serviceType: serviceTypeOf(row.classGrade),
      })),
      total,
      summary: {
        total: summaryRow?.total ?? 0,
        present: summaryRow?.present ?? 0,
        absent: summaryRow?.absent ?? 0,
        late: summaryRow?.late ?? 0,
        excused: summaryRow?.excused ?? 0,
      },
      byServant,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (error: unknown) {
    console.error('Get servant attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب سجلات حضور الخدام');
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
      return badRequest('بيانات الحضور غير صالحة');
    }

    const servantId = body.servantId;
    const classId = body.classId;
    const date = body.date;
    const status = oneOf(body.status ?? 'present', ATTENDANCE_STATUSES);
    const meetingKey = normalizeMeetingKey(body.meetingKey);
    const notes =
      typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) || null : null;

    if (!isUuid(servantId)) return badRequest('معرّف الخادم غير صالح');
    if (!isUuid(classId)) return badRequest('معرّف الفصل غير صالح');
    if (!isIsoDate(date)) return badRequest('التاريخ غير صالح');
    if (!status) return badRequest('حالة الحضور غير صالحة');
    if (!meetingKey) return badRequest('معرّف الاجتماع غير صالح');

    const classRow = await classInChurch(classId, tenantId);
    if (!classRow) return notFound('الفصل غير موجود');
    if (!canWriteServantAttendance(access, classId)) return forbidden(ATTENDANCE_DENIED);
    if (!(await servantBelongsToClass(servantId, classId))) {
      return badRequest('الخادم غير معيّن لهذا الفصل');
    }

    const session = await ensureAttendanceSession({
      churchId: tenantId,
      classId,
      date,
      meetingKey,
      title: body.meetingTitle as string | undefined,
      notes: body.sessionNotes as string | undefined,
      actorId: auth.sub,
    });

    const inserted = await queryOne<{ id: string }>(
      `INSERT INTO "servant_attendance"
         ("id", "churchId", "servantId", "classId", "sessionId", "date", "status",
          "notes", "recordedBy", "updatedBy", "createdAt", "updatedAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $8, now(), now())
       ON CONFLICT ("sessionId", "servantId") WHERE "sessionId" IS NOT NULL DO NOTHING
       RETURNING "id"`,
      [tenantId, servantId, classId, session.id, date, status, notes, auth.sub],
    );

    if (!inserted) {
      return conflict('تم تسجيل حضور هذا الخادم مسبقًا في هذا الاجتماع');
    }

    const after = {
      classId,
      sessionId: session.id,
      servantId,
      date,
      meetingKey,
      status,
      notes,
    };
    await recordAudit({
      actorId: access.userId,
      action: 'servant_attendance.create',
      entityType: 'servant_attendance',
      entityId: inserted.id,
      after,
      ip: requestIp(req),
    });

    return jsonResponse(
      { id: inserted.id, sessionId: session.id, meetingKey, message: 'تم تسجيل الحضور بنجاح' },
      201,
    );
  } catch (error: unknown) {
    console.error('Create servant attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تسجيل حضور الخادم');
  }
}

async function PUTHandler(req: Request) {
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
      return badRequest('بيانات الحضور غير صالحة');
    }

    const id = body.id;
    if (!isUuid(id)) return badRequest('معرّف السجل غير صالح');

    const existing = await loadAttendanceRow(id, tenantId);
    if (!existing) return notFound('سجل الحضور غير موجود');
    if (!canWriteServantAttendance(access, existing.classId)) {
      return forbidden(ATTENDANCE_DENIED);
    }

    const status =
      body.status === undefined ? undefined : oneOf(body.status, ATTENDANCE_STATUSES);
    if (body.status !== undefined && !status) return badRequest('حالة الحضور غير صالحة');
    if (body.status === undefined && body.notes === undefined) {
      return badRequest('لا يوجد تغيير لتسجيله');
    }
    const notes =
      body.notes === undefined
        ? undefined
        : typeof body.notes === 'string'
          ? body.notes.trim().slice(0, 500) || null
          : null;

    const updated = await queryOne<{
      id: string;
      status: string;
      notes: string | null;
      updatedBy: string | null;
    }>(
      `UPDATE "servant_attendance"
       SET "status" = COALESCE($2, "status"),
           "notes" = CASE WHEN $3::boolean THEN $4 ELSE "notes" END,
           "updatedBy" = $5,
           "updatedAt" = now()
       WHERE "id" = $1
       RETURNING "id", "status"::text AS "status", "notes", "updatedBy"`,
      [id, status ?? null, body.notes !== undefined, notes ?? null, auth.sub],
    );

    if (!updated) return notFound('سجل الحضور غير موجود');

    await recordAudit({
      actorId: access.userId,
      action: 'servant_attendance.update',
      entityType: 'servant_attendance',
      entityId: id,
      before: {
        classId: existing.classId,
        sessionId: existing.sessionId,
        servantId: existing.servantId,
        date: existing.date,
        status: existing.status,
        notes: existing.notes,
      },
      after: {
        classId: existing.classId,
        sessionId: existing.sessionId,
        servantId: existing.servantId,
        date: existing.date,
        status: updated.status,
        notes: updated.notes,
      },
      ip: requestIp(req),
    });

    return jsonResponse({ id: updated.id, message: 'تم تحديث سجل الحضور بنجاح' });
  } catch (error: unknown) {
    console.error('Update servant attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحديث سجل الحضور');
  }
}

async function DELETEHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!isUuid(id)) return badRequest('معرّف السجل غير صالح');

    const existing = await loadAttendanceRow(id, tenantId);
    if (!existing) return notFound('سجل الحضور غير موجود');
    if (!canWriteServantAttendance(access, existing.classId)) {
      return forbidden(ATTENDANCE_DENIED);
    }

    await query(`DELETE FROM "servant_attendance" WHERE "id" = $1`, [id]);
    await recordAudit({
      actorId: access.userId,
      action: 'servant_attendance.delete',
      entityType: 'servant_attendance',
      entityId: id,
      before: {
        classId: existing.classId,
        sessionId: existing.sessionId,
        servantId: existing.servantId,
        date: existing.date,
        status: existing.status,
        notes: existing.notes,
      },
      ip: requestIp(req),
    });

    return jsonResponse({ message: 'تم حذف سجل الحضور بنجاح' });
  } catch (error: unknown) {
    console.error('Delete servant attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر حذف سجل الحضور');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
export const PUT = withTenant(PUTHandler);
export const DELETE = withTenant(DELETEHandler);
