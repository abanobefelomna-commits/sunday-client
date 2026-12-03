import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canReadServantAttendance,
  servantAttendanceClassScope,
  jsonResponse,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { attendanceRate } from '@/src/server/servant-attendance';
import { isIsoDate, isUuid } from '@/src/server/validation';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenantId = requireTenantContext().churchId;
    const { searchParams } = new URL(req.url);

    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    const servantId = isUuid(searchParams.get('servantId')) ? searchParams.get('servantId') : null;
    const leaderId = isUuid(searchParams.get('leaderId')) ? searchParams.get('leaderId') : null;
    const dateFrom = isIsoDate(searchParams.get('dateFrom')) ? searchParams.get('dateFrom') : null;
    const dateTo = isIsoDate(searchParams.get('dateTo')) ? searchParams.get('dateTo') : null;

    const scopeIds = servantAttendanceClassScope(access);
    if (scopeIds !== null && scopeIds.length === 0) {
      return jsonResponse({
        totals: {
          servants: 0,
          records: 0,
          present: 0,
          absent: 0,
          late: 0,
          excused: 0,
          attendanceRate: null,
          absenceRate: null,
        },
        byClass: [],
        weekly: [],
        monthly: [],
      });
    }
    if (classId && !canReadServantAttendance(access, classId)) {
      return forbidden('إحصائيات تحضير الخدام غير متاحة لهذا الحساب');
    }

    const params = [tenantId, classId, servantId, leaderId, dateFrom, dateTo, scopeIds];

    const recordFilter = `
       a."churchId" = $1
       AND c."deletedAt" IS NULL
       AND ($2::uuid IS NULL OR c."id" = $2)
       AND ($3::uuid IS NULL OR a."servantId" = $3)
       AND ($4::uuid IS NULL OR c."leadServantId" = $4)
       AND ($5::date IS NULL OR a."date" >= $5)
       AND ($6::date IS NULL OR a."date" <= $6)
       AND ($7::uuid[] IS NULL OR c."id" = ANY($7::uuid[]))`;

    const totalsRow = await queryOne<{
      records: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
    }>(
      `SELECT
         COUNT(*)::int AS records,
         COUNT(*) FILTER (WHERE a."status" = 'present')::int AS present,
         COUNT(*) FILTER (WHERE a."status" = 'absent')::int AS absent,
         COUNT(*) FILTER (WHERE a."status" = 'late')::int AS late,
         COUNT(*) FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "servant_attendance" a
       JOIN "classes" c ON c."id" = a."classId"
       WHERE ${recordFilter}`,
      params,
    );

    const servantsRow = await queryOne<{ servants: number }>(
      `SELECT COUNT(DISTINCT sc."servantsId")::int AS servants
       FROM "servants_classes" sc
       JOIN "classes" c ON c."id" = sc."classesId"
       WHERE c."churchId" = $1
         AND c."deletedAt" IS NULL
         AND ($2::uuid IS NULL OR c."id" = $2)
         AND ($4::uuid IS NULL OR c."leadServantId" = $4)
         AND ($7::uuid[] IS NULL OR c."id" = ANY($7::uuid[]))`,
      params,
    );

    const byClass = await query<{
      id: string;
      name: string;
      leaderName: string | null;
      servants: number;
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
    }>(
      `SELECT
         c."id",
         c."name",
         ls."name" AS "leaderName",
         (SELECT COUNT(*)::int FROM "servants_classes" sc WHERE sc."classesId" = c."id") AS servants,
         COUNT(a."id")::int AS total,
         COUNT(a."id") FILTER (WHERE a."status" = 'present')::int AS present,
         COUNT(a."id") FILTER (WHERE a."status" = 'absent')::int AS absent,
         COUNT(a."id") FILTER (WHERE a."status" = 'late')::int AS late,
         COUNT(a."id") FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "classes" c
       LEFT JOIN "servants" ls ON ls."id" = c."leadServantId"
       LEFT JOIN "servant_attendance" a
         ON a."classId" = c."id"
        AND a."churchId" = $1
        AND ($3::uuid IS NULL OR a."servantId" = $3)
        AND ($5::date IS NULL OR a."date" >= $5)
        AND ($6::date IS NULL OR a."date" <= $6)
       WHERE c."churchId" = $1
         AND c."deletedAt" IS NULL
         AND ($2::uuid IS NULL OR c."id" = $2)
         AND ($4::uuid IS NULL OR c."leadServantId" = $4)
         AND ($7::uuid[] IS NULL OR c."id" = ANY($7::uuid[]))
       GROUP BY c."id", c."name", ls."name"
       ORDER BY c."sortOrder" ASC, c."createdAt" ASC`,
      params,
    );

    const weekly = await query<{
      weekStart: string;
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
    }>(
      `SELECT
         to_char(date_trunc('week', a."date"), 'YYYY-MM-DD') AS "weekStart",
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE a."status" = 'present')::int AS present,
         COUNT(*) FILTER (WHERE a."status" = 'absent')::int AS absent,
         COUNT(*) FILTER (WHERE a."status" = 'late')::int AS late,
         COUNT(*) FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "servant_attendance" a
       JOIN "classes" c ON c."id" = a."classId"
       WHERE ${recordFilter}
       GROUP BY date_trunc('week', a."date")
       ORDER BY date_trunc('week', a."date") DESC
       LIMIT 26`,
      params,
    );

    const monthly = await query<{
      monthStart: string;
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
    }>(
      `SELECT
         to_char(date_trunc('month', a."date"), 'YYYY-MM-DD') AS "monthStart",
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE a."status" = 'present')::int AS present,
         COUNT(*) FILTER (WHERE a."status" = 'absent')::int AS absent,
         COUNT(*) FILTER (WHERE a."status" = 'late')::int AS late,
         COUNT(*) FILTER (WHERE a."status" = 'excused')::int AS excused
       FROM "servant_attendance" a
       JOIN "classes" c ON c."id" = a."classId"
       WHERE ${recordFilter}
       GROUP BY date_trunc('month', a."date")
       ORDER BY date_trunc('month', a."date") DESC
       LIMIT 24`,
      params,
    );

    const present = totalsRow?.present ?? 0;
    const absent = totalsRow?.absent ?? 0;
    const late = totalsRow?.late ?? 0;
    const records = totalsRow?.records ?? 0;

    return jsonResponse({
      totals: {
        servants: servantsRow?.servants ?? 0,
        records,
        present,
        absent,
        late,
        excused: totalsRow?.excused ?? 0,
        attendanceRate: attendanceRate(present, late, records),
        absenceRate: records > 0 ? Math.round((absent / records) * 1000) / 10 : null,
      },
      byClass: byClass.map((row) => ({
        ...row,
        attendanceRate: attendanceRate(row.present, row.late, row.total),
        absenceRate: row.total > 0 ? Math.round((row.absent / row.total) * 1000) / 10 : null,
      })),
      weekly: weekly.map((row) => ({
        ...row,
        attendanceRate: attendanceRate(row.present, row.late, row.total),
      })),
      monthly: monthly.map((row) => ({
        ...row,
        attendanceRate: attendanceRate(row.present, row.late, row.total),
      })),
      range: { dateFrom, dateTo },
    });
  } catch (error: unknown) {
    console.error('Servant attendance stats error:', error);
    return serverError('تعذر جلب إحصائيات تحضير الخدام');
  }
}

export const GET = withTenant(GETHandler);
