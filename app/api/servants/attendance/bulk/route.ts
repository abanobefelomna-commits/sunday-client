import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne, transaction } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canWriteServantAttendance,
  jsonResponse,
  forbidden,
  unauthorized,
  serverError,
  badRequest,
  notFound,
} from '@/src/server/middleware';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  ensureServantAttendanceSchema,
  normalizeMeetingKey,
  normalizeMeetingTitle,
} from '@/src/server/servant-attendance';
import {
  ATTENDANCE_STATUSES,
  isIsoDate,
  isUuid,
  oneOf,
} from '@/src/server/validation';

interface DraftRecord {
  servantId: string;
  status: string;
  notes: string | null;
}

/**
 * Save a whole meeting in one request.
 *
 * The session row and every attendance row are written in one transaction, so
 * a partially saved meeting can never appear in history. Every changed record
 * is captured in the audit log with its previous and new values.
 */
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
      return badRequest('بيانات التحضير غير صالحة');
    }

    const classId = body.classId;
    const date = body.date;
    const meetingKey = normalizeMeetingKey(body.meetingKey);
    const meetingTitle = normalizeMeetingTitle(body.meetingTitle);
    const sessionNotes = normalizeMeetingTitle(body.sessionNotes, 500);
    const records = body.records;

    if (!isUuid(classId)) return badRequest('معرّف الفصل غير صالح');
    if (!isIsoDate(date)) return badRequest('التاريخ غير صالح');
    if (!meetingKey) return badRequest('معرّف الاجتماع غير صالح');
    if (!Array.isArray(records) || records.length === 0) {
      return badRequest('لا توجد سجلات تحضير للحفظ');
    }
    if (records.length > 500) return badRequest('الحد الأقصى 500 خادم في الاجتماع');

    const classRow = await queryOne<{ id: string; name: string }>(
      `SELECT "id", "name" FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL
       LIMIT 1`,
      [classId, tenantId],
    );
    if (!classRow) return notFound('الفصل غير موجود');
    if (!canWriteServantAttendance(access, classId)) {
      return forbidden('تحضير الخدام متاح لقائد الفصل والمسؤول العام والكاهن فقط');
    }

    const seen = new Set<string>();
    const drafts: DraftRecord[] = [];
    for (const raw of records) {
      const record = raw as Record<string, unknown>;
      const servantId = record?.servantId;
      const status = oneOf(record?.status, ATTENDANCE_STATUSES);
      if (!isUuid(servantId)) return badRequest('معرّف أحد الخدام غير صالح');
      if (!status) return badRequest('حالة الحضور غير صالحة');
      if (seen.has(servantId)) return badRequest('لا يمكن تسجيل الخادم مرتين في الاجتماع');
      seen.add(servantId);
      drafts.push({
        servantId,
        status,
        notes:
          typeof record?.notes === 'string' ? record.notes.trim().slice(0, 500) || null : null,
      });
    }

    const members = await query<{ id: string }>(
      `SELECT "servantsId" AS "id" FROM "servants_classes"
       WHERE "classesId" = $1 AND "servantsId" = ANY($2::uuid[])`,
      [classId, drafts.map((row) => row.servantId)],
    );
    if (members.length !== drafts.length) {
      return badRequest('أحد الخدام غير معيّن لهذا الفصل');
    }

    const existingSession = await queryOne<{ id: string }>(
      `SELECT "id" FROM "servant_attendance_sessions"
       WHERE "classId" = $1 AND "date" = $2 AND "meetingKey" = $3
       LIMIT 1`,
      [classId, date, meetingKey],
    );

    const beforeRows = existingSession
      ? await query<{
          id: string;
          servantId: string;
          status: string;
          notes: string | null;
          recordedBy: string | null;
          updatedBy: string | null;
        }>(
          `SELECT "id", "servantId", "status"::text AS "status", "notes",
                  "recordedBy", "updatedBy"
           FROM "servant_attendance"
           WHERE "sessionId" = $1`,
          [existingSession.id],
        )
      : [];

    const [sessionResult, attendanceResult] = await transaction<{
      id: string;
      servantId?: string;
      status?: string;
      notes?: string | null;
    }>([
      {
        text: `INSERT INTO "servant_attendance_sessions"
                 ("id", "churchId", "classId", "date", "meetingKey", "title", "notes",
                  "createdBy", "updatedBy", "createdAt", "updatedAt")
               VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $7, now(), now())
               ON CONFLICT ("classId", "date", "meetingKey") DO UPDATE
                 SET "title" = COALESCE(EXCLUDED."title", "servant_attendance_sessions"."title"),
                     "notes" = COALESCE(EXCLUDED."notes", "servant_attendance_sessions"."notes"),
                     "updatedBy" = EXCLUDED."updatedBy",
                     "updatedAt" = now()
               RETURNING "id"`,
        params: [tenantId, classId, date, meetingKey, meetingTitle, sessionNotes, auth.sub],
      },
      {
        text: `INSERT INTO "servant_attendance"
                 ("id", "churchId", "servantId", "classId", "sessionId", "date", "status",
                  "notes", "recordedBy", "updatedBy", "createdAt", "updatedAt")
               SELECT uuid_generate_v4(), $1, u."servantId", $2, s."id", $3,
                      u."status"::attendance_status_enum, u."notes", $4, $4, now(), now()
               FROM unnest($5::uuid[], $6::text[], $7::text[])
                 AS u("servantId", "status", "notes")
               CROSS JOIN (
                 SELECT "id" FROM "servant_attendance_sessions"
                 WHERE "classId" = $2 AND "date" = $3 AND "meetingKey" = $8
               ) s
               ON CONFLICT ("sessionId", "servantId") WHERE "sessionId" IS NOT NULL
               DO UPDATE
                 SET "status" = EXCLUDED."status",
                     "notes" = EXCLUDED."notes",
                     "updatedBy" = EXCLUDED."updatedBy",
                     "updatedAt" = now()
               RETURNING "id", "servantId", "status"::text AS "status", "notes"`,
        params: [
          tenantId,
          classId,
          date,
          auth.sub,
          drafts.map((row) => row.servantId),
          drafts.map((row) => row.status),
          drafts.map((row) => row.notes),
          meetingKey,
        ],
      },
    ]);

    const sessionId = sessionResult?.[0]?.id ?? existingSession?.id ?? null;
    const beforeById = new Map(beforeRows.map((row) => [row.servantId, row]));
    const afterById = new Map(
      (attendanceResult ?? [])
        .filter((row) => row.servantId)
        .map((row) => [row.servantId as string, row]),
    );
    const changed = drafts
      .filter((draft) => {
        const before = beforeById.get(draft.servantId);
        return (
          !before ||
          before.status !== draft.status ||
          (before.notes ?? null) !== (draft.notes ?? null)
        );
      })
      .map((draft) => {
        const before = beforeById.get(draft.servantId);
        const after = afterById.get(draft.servantId);
        return {
          servantId: draft.servantId,
          before: before
            ? { status: before.status, notes: before.notes }
            : null,
          after: { status: after?.status ?? draft.status, notes: after?.notes ?? draft.notes },
        };
      });

    const summary = drafts.reduce<Record<string, number>>((acc, draft) => {
      acc[draft.status] = (acc[draft.status] || 0) + 1;
      return acc;
    }, {});

    await recordAudit({
      actorId: access.userId,
      action: 'servant_attendance.bulk_save',
      entityType: 'servant_attendance_session',
      entityId: sessionId,
      before: changed.map((row) => ({ servantId: row.servantId, ...(row.before ?? {}) })),
      after: {
        classId,
        date,
        meetingKey,
        sessionId,
        summary,
        records: changed.map((row) => ({ servantId: row.servantId, ...row.after })),
      },
      ip: requestIp(req),
    });

    return jsonResponse({
      sessionId,
      classId,
      date,
      meetingKey,
      saved: drafts.length,
      changed: changed.length,
      summary,
      message: 'تم حفظ التحضير بنجاح',
    });
  } catch (error: unknown) {
    console.error('Bulk servant attendance error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر حفظ التحضير');
  }
}

export const POST = withTenant(POSTHandler);
