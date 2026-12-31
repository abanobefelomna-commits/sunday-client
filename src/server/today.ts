import { query } from './db';
import { upcomingBirthdayKeys } from '../../app/lib/birthdays';
import { mediaDescriptorFromMeta } from './upload';

export interface TodayAttendanceSummary {
  /** Present or late — both count as attended. */
  present: number;
  absent: number;
  late: number;
  excused: number;
  recorded: number;
}

export interface TodayAbsentChild {
  id: string;
  childId: string;
  name: string;
  className: string | null;
  parentPhone: string | null;
  date: string | null;
  avatar: string | null;
  hasAvatar: boolean;
  avatarVersion: string | null;
}

export interface TodayAbsentServant {
  id: string;
  servantId: string;
  name: string;
  role: string | null;
  classId: string | null;
  className: string | null;
  classGrade: string | null;
  date: string | null;
  avatar: string | null;
  hasAvatar: boolean;
  avatarVersion: string | null;
}

interface AbsentTodayRow {
  id: string;
  name: string;
  className: string | null;
  parentPhone: string | null;
  date: string | null;
  hasAvatar: boolean;
  avatarUrl: string | null;
  avatarVersion: string | null;
}

interface AbsentServantTodayRow {
  id: string;
  name: string;
  role: string | null;
  classId: string | null;
  className: string | null;
  classGrade: string | null;
  date: string | null;
  hasAvatar: boolean;
  avatarUrl: string | null;
  avatarVersion: string | null;
}

interface SummaryRow {
  present: number;
  absent: number;
  late: number;
  excused: number;
  recorded: number;
}

/**
 * `scope` is the classes the account may read; null means every class.
 *
 * Both attendance summaries are person-level: a person is counted once even
 * when linked to more than one class or meeting. A servant with any
 * present/late record today is treated as attended; a servant listed as
 * absent is only counted as absent when they have no present/late record
 * today, so overlapping class memberships never double-count or make one
 * person both present and absent.
 */
export async function loadToday(
  scope: string[] | null,
  today: string,
  include: {
    attendance: boolean;
    followUps: boolean;
    servantAttendance?: boolean;
    servantScope?: string[] | null;
    churchId?: string | null;
  },
) {
  const servantAttendance = include.servantAttendance === true && Boolean(include.churchId);
  const servantScope = include.servantScope ?? null;
  const churchId = include.churchId ?? null;

  const [
    absent,
    followUps,
    birthdays,
    summaryRows,
    absentTodayRows,
    servantSummaryRows,
    absentServantTodayRows,
  ] = await Promise.all([
    include.attendance
      ? query<{
          id: string;
          name: string;
          className: string | null;
          parentPhone: string | null;
          date: string | null;
        }>(
          `SELECT c."id", c."name", k."name" AS "className", c."parentPhone", last."date"::text AS "date"
           FROM "children" c
           JOIN LATERAL (
             SELECT a."status"::text AS "status", a."date"
             FROM "attendance" a WHERE a."childId" = c."id"
             ORDER BY a."date" DESC LIMIT 1
           ) last ON true
           LEFT JOIN "classes" k ON k."id" = c."classId"
           WHERE c."deletedAt" IS NULL
             AND last."status" = 'absent'
             AND last."date" >= $2::date - 14
             AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
           ORDER BY k."name", c."name" LIMIT 100`,
          [scope, today],
        )
      : Promise.resolve([]),
    include.followUps
      ? query<{
          id: string;
          childId: string;
          name: string;
          parentPhone: string | null;
          reason: string;
          priority: string;
          date: string | null;
        }>(
          `SELECT f."id", c."id" AS "childId", c."name", c."parentPhone", f."reason",
                  f."priority", f."dueDate"::text AS "date"
           FROM "follow_ups" f
           JOIN "children" c ON c."id" = f."childId" AND c."deletedAt" IS NULL
           WHERE f."status" IN ('open', 'in_progress')
             AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
           ORDER BY f."dueDate" ASC NULLS LAST, c."name" LIMIT 100`,
          [scope],
        )
      : Promise.resolve([]),
    query<{
      id: string;
      name: string;
      className: string | null;
      parentPhone: string | null;
      date: string | null;
    }>(
      `SELECT c."id", c."name", k."name" AS "className", c."parentPhone", c."birthDate"::text AS "date"
       FROM "children" c
       LEFT JOIN "classes" k ON k."id" = c."classId"
       WHERE c."deletedAt" IS NULL
         AND to_char(c."birthDate", 'MM-DD') = ANY($2::text[])
         AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
       ORDER BY array_position($2::text[], to_char(c."birthDate", 'MM-DD')), c."name" LIMIT 100`,
      [scope, upcomingBirthdayKeys(today)],
    ),
    include.attendance
      ? query<SummaryRow>(
          `SELECT
             COUNT(DISTINCT a."childId") FILTER (WHERE a."status"::text IN ('present', 'late'))::int AS "present",
             COUNT(DISTINCT a."childId") FILTER (WHERE a."status"::text = 'absent')::int AS "absent",
             COUNT(DISTINCT a."childId") FILTER (WHERE a."status"::text = 'late')::int AS "late",
             COUNT(DISTINCT a."childId") FILTER (WHERE a."status"::text = 'excused')::int AS "excused",
             COUNT(DISTINCT a."childId")::int AS "recorded"
           FROM "attendance" a
           JOIN "children" c ON c."id" = a."childId" AND c."deletedAt" IS NULL
           WHERE a."date" = $2::date
             AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))`,
          [scope, today],
        )
      : Promise.resolve([] as SummaryRow[]),
    include.attendance
      ? query<AbsentTodayRow>(
          `SELECT c."id", c."name", k."name" AS "className", c."parentPhone",
                  a."date"::text AS "date",
                  (c."avatar" IS NOT NULL AND c."avatar" <> '') AS "hasAvatar",
                  CASE WHEN c."avatar" IS NOT NULL AND c."avatar" <> ''
                             AND c."avatar" NOT LIKE 'data:%'
                             AND c."avatar" NOT LIKE 'r2:%'
                    THEN c."avatar" ELSE NULL END AS "avatarUrl",
                  FLOOR(EXTRACT(EPOCH FROM c."updatedAt"))::bigint::text AS "avatarVersion"
           FROM "attendance" a
           JOIN "children" c ON c."id" = a."childId" AND c."deletedAt" IS NULL
           LEFT JOIN "classes" k ON k."id" = c."classId"
           WHERE a."date" = $2::date
             AND a."status"::text = 'absent'
             AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
           ORDER BY k."name" NULLS LAST, c."name"
           LIMIT 200`,
          [scope, today],
        )
      : Promise.resolve([] as AbsentTodayRow[]),
    servantAttendance
      ? query<SummaryRow>(
          `WITH today_rows AS (
             SELECT a."servantId", a."status"::text AS "status"
             FROM "servant_attendance" a
             JOIN "classes" c ON c."id" = a."classId"
             WHERE a."churchId" = $1
               AND c."churchId" = $1
               AND c."deletedAt" IS NULL
               AND a."date" = $2::date
               AND ($3::uuid[] IS NULL OR a."classId" = ANY($3::uuid[]))
           ),
           per_servant AS (
             SELECT
               "servantId",
               bool_or("status" IN ('present', 'late')) AS "attended",
               bool_or("status" = 'absent') AS "absent",
               bool_or("status" = 'late') AS "late",
               bool_or("status" = 'excused') AS "excused"
             FROM today_rows
             GROUP BY "servantId"
           )
           SELECT
             COUNT(*) FILTER (WHERE "attended")::int AS "present",
             COUNT(*) FILTER (WHERE "absent" AND NOT "attended")::int AS "absent",
             COUNT(*) FILTER (WHERE "attended" AND "late")::int AS "late",
             COUNT(*) FILTER (WHERE "excused" AND NOT "attended" AND NOT "absent")::int AS "excused",
             COUNT(*)::int AS "recorded"
           FROM per_servant`,
          [churchId, today, servantScope],
        )
      : Promise.resolve([] as SummaryRow[]),
    servantAttendance
      ? query<AbsentServantTodayRow>(
          `WITH today_rows AS (
             SELECT a."servantId", a."status"::text AS "status",
                    a."classId", a."date"::text AS "date"
             FROM "servant_attendance" a
             JOIN "classes" c ON c."id" = a."classId"
             WHERE a."churchId" = $1
               AND c."churchId" = $1
               AND c."deletedAt" IS NULL
               AND a."date" = $2::date
               AND ($3::uuid[] IS NULL OR a."classId" = ANY($3::uuid[]))
           ),
           absent_servants AS (
             SELECT "servantId"
             FROM today_rows
             GROUP BY "servantId"
             HAVING bool_or("status" = 'absent')
                AND NOT bool_or("status" IN ('present', 'late'))
           ),
           picked AS (
             SELECT DISTINCT ON (tr."servantId")
               s."id",
               s."name",
               s."role"::text AS "role",
               c."id" AS "classId",
               c."name" AS "className",
               c."grade"::text AS "classGrade",
               tr."date",
               (s."avatar" IS NOT NULL AND s."avatar" <> '') AS "hasAvatar",
               CASE WHEN s."avatar" IS NOT NULL AND s."avatar" <> ''
                          AND s."avatar" NOT LIKE 'data:%'
                          AND s."avatar" NOT LIKE 'r2:%'
                    THEN s."avatar" ELSE NULL END AS "avatarUrl",
               FLOOR(EXTRACT(EPOCH FROM s."updatedAt"))::bigint::text AS "avatarVersion"
             FROM absent_servants ab
             JOIN "servants" s ON s."id" = ab."servantId"
             JOIN today_rows tr ON tr."servantId" = s."id" AND tr."status" = 'absent'
             JOIN "classes" c ON c."id" = tr."classId"
             ORDER BY tr."servantId", c."name" NULLS LAST, tr."date" DESC
           )
           SELECT "id", "name", "role", "classId", "className", "classGrade", "date",
                  "hasAvatar", "avatarUrl", "avatarVersion"
           FROM picked
           ORDER BY "className" NULLS LAST, "name"
           LIMIT 200`,
          [churchId, today, servantScope],
        )
      : Promise.resolve([] as AbsentServantTodayRow[]),
  ]);

  const summaryRow = summaryRows[0];
  const attendanceSummary: TodayAttendanceSummary | null = include.attendance
    ? {
        present: summaryRow?.present ?? 0,
        absent: summaryRow?.absent ?? 0,
        late: summaryRow?.late ?? 0,
        excused: summaryRow?.excused ?? 0,
        recorded: summaryRow?.recorded ?? 0,
      }
    : null;

  const todayAbsent: TodayAbsentChild[] = absentTodayRows.map((row) => {
    const media = mediaDescriptorFromMeta(
      {
        hasMedia: row.hasAvatar,
        externalUrl: row.avatarUrl,
        version: row.avatarVersion,
      },
      `/api/children/${row.id}/avatar`,
    );
    return {
      id: row.id,
      childId: row.id,
      name: row.name,
      className: row.className,
      parentPhone: row.parentPhone,
      date: row.date,
      avatar: media.url,
      hasAvatar: media.hasMedia,
      avatarVersion: media.version,
    };
  });

  const servantSummaryRow = servantSummaryRows[0];
  const servantAttendanceSummary: TodayAttendanceSummary | null = servantAttendance
    ? {
        present: servantSummaryRow?.present ?? 0,
        absent: servantSummaryRow?.absent ?? 0,
        late: servantSummaryRow?.late ?? 0,
        excused: servantSummaryRow?.excused ?? 0,
        recorded: servantSummaryRow?.recorded ?? 0,
      }
    : null;

  const todayAbsentServants: TodayAbsentServant[] = absentServantTodayRows.map((row) => {
    const media = mediaDescriptorFromMeta(
      {
        hasMedia: row.hasAvatar,
        externalUrl: row.avatarUrl,
        version: row.avatarVersion,
      },
      `/api/servants/${row.id}/avatar`,
    );
    return {
      id: row.id,
      servantId: row.id,
      name: row.name,
      role: row.role,
      classId: row.classId,
      className: row.className,
      classGrade: row.classGrade,
      date: row.date,
      avatar: media.url,
      hasAvatar: media.hasMedia,
      avatarVersion: media.version,
    };
  });

  return {
    absent,
    followUps,
    birthdays,
    attendanceSummary,
    todayAbsent,
    servantAttendanceSummary,
    todayAbsentServants,
  };
}
