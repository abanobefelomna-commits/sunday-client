import { query, queryOne } from './db';

const ensuredChurches = new Map<string, Promise<void>>();

/**
 * Ensure the `servant_attendance_sessions` table and session/church columns on
 * `servant_attendance` exist for the given tenant church.
 *
 * Existing church databases provisioned before migration 016 may not have
 * had `migrate-tenant.mjs` executed yet; without this self-healing check,
 * `GET /api/servants/attendance/sessions` throws 42P01/42703 ("فشل جلب اجتماعات تحضير الخدام").
 * Statements are additive and idempotent and cached per churchId in-memory.
 */
export async function ensureServantAttendanceSchema(churchId: string): Promise<void> {
  const existing = ensuredChurches.get(churchId);
  if (existing) return existing;

  const task = (async () => {
    try {
      const check = await queryOne<{ tbl: string | null; cols: number }>(
        `SELECT to_regclass('public.servant_attendance_sessions')::text AS "tbl",
                (SELECT COUNT(*)::int
                 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = 'servant_attendance'
                   AND column_name IN ('churchId', 'sessionId', 'updatedBy')) AS "cols"`,
      );

      if (check?.tbl && check.cols === 3) {
        return;
      }

      const statements = [
        `CREATE TABLE IF NOT EXISTS "servant_attendance_sessions" (
          "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
          "churchId" uuid NOT NULL REFERENCES "tenant_identity"("churchId") ON DELETE CASCADE,
          "classId" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
          "date" date NOT NULL,
          "meetingKey" varchar(40) NOT NULL DEFAULT 'default',
          "title" varchar(160),
          "notes" varchar(500),
          "createdBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
          "updatedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
          "createdAt" timestamptz NOT NULL DEFAULT now(),
          "updatedAt" timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT "UQ_servant_attendance_sessions_class_date_meeting"
            UNIQUE ("classId", "date", "meetingKey")
        )`,
        `CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_sessions_church_date"
          ON "servant_attendance_sessions" ("churchId", "date" DESC)`,
        `CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_sessions_class_date"
          ON "servant_attendance_sessions" ("classId", "date" DESC)`,
        `ALTER TABLE "servant_attendance" ADD COLUMN IF NOT EXISTS "churchId" uuid`,
        `ALTER TABLE "servant_attendance" ADD COLUMN IF NOT EXISTS "sessionId" uuid`,
        `ALTER TABLE "servant_attendance" ADD COLUMN IF NOT EXISTS "updatedBy" uuid`,
        `UPDATE "servant_attendance"
         SET "churchId" = COALESCE(
           (SELECT "churchId" FROM "tenant_identity" LIMIT 1),
           $1::uuid
         )
         WHERE "churchId" IS NULL`,
        `INSERT INTO "servant_attendance_sessions"
           ("id", "churchId", "classId", "date", "meetingKey", "createdBy", "createdAt", "updatedAt")
         SELECT uuid_generate_v4(), a."churchId", a."classId", a."date", 'default',
                MIN(a."recordedBy"::text)::uuid, MIN(a."createdAt"), now()
         FROM "servant_attendance" a
         WHERE a."sessionId" IS NULL AND a."churchId" IS NOT NULL
         GROUP BY a."churchId", a."classId", a."date"
         ON CONFLICT ("classId", "date", "meetingKey") DO NOTHING`,
        `UPDATE "servant_attendance" a
         SET "sessionId" = s."id"
         FROM "servant_attendance_sessions" s
         WHERE a."sessionId" IS NULL
           AND s."classId" = a."classId"
           AND s."date" = a."date"
           AND s."meetingKey" = 'default'`,
        `ALTER TABLE "servant_attendance" DROP CONSTRAINT IF EXISTS "UQ_servant_attendance_servant_date"`,
        `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_servant_attendance_session_servant"
           ON "servant_attendance" ("sessionId", "servantId")
           WHERE "sessionId" IS NOT NULL`,
        `CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_church_class_date"
           ON "servant_attendance" ("churchId", "classId", "date" DESC)`,
        `CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_church_servant_date"
           ON "servant_attendance" ("churchId", "servantId", "date" DESC)`,
        `CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_session"
           ON "servant_attendance" ("sessionId")`,
      ];

      for (const stmt of statements) {
        if (stmt.includes('$1::uuid')) {
          await query(stmt, [churchId]);
        } else {
          await query(stmt);
        }
      }

      // Record migration 016 if tenant_migrations table exists.
      await query(
        `INSERT INTO "tenant_migrations" ("name")
         VALUES ('016_servant_attendance_sessions')
         ON CONFLICT ("name") DO NOTHING`,
      ).catch(() => undefined);
    } catch (error) {
      ensuredChurches.delete(churchId);
      throw error;
    }
  })();

  ensuredChurches.set(churchId, task);
  return task;
}

/**
 * Servant attendance is organised by meeting, not by weekday. A meeting is a
 * (class, date, meetingKey) session, so the same class can hold several
 * meetings on one day and attendance can be recorded on any day of the week.
 */

export const DEFAULT_MEETING_KEY = 'default';

export interface AttendanceSessionRow {
  id: string;
  churchId: string;
  classId: string;
  date: string;
  meetingKey: string;
  title: string | null;
  notes: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Stable, URL-safe identifier for a meeting inside a class/day. */
export function normalizeMeetingKey(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return DEFAULT_MEETING_KEY;
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(key)) return null;
  return key;
}

export function normalizeMeetingTitle(value: unknown, maxLength = 160): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

export async function findAttendanceSession(input: {
  churchId: string;
  classId: string;
  date: string;
  meetingKey: string;
}): Promise<AttendanceSessionRow | null> {
  return queryOne<AttendanceSessionRow>(
    `SELECT "id", "churchId", "classId", "date"::text AS "date", "meetingKey",
            "title", "notes", "createdBy", "updatedBy", "createdAt", "updatedAt"
     FROM "servant_attendance_sessions"
     WHERE "churchId" = $1 AND "classId" = $2 AND "date" = $3 AND "meetingKey" = $4
     LIMIT 1`,
    [input.churchId, input.classId, input.date, input.meetingKey],
  );
}

/**
 * Create the meeting if it does not exist yet. The unique constraint makes this
 * safe under concurrent requests from two leaders of the same class.
 */
export async function ensureAttendanceSession(input: {
  churchId: string;
  classId: string;
  date: string;
  meetingKey: string;
  title?: string | null;
  notes?: string | null;
  actorId: string;
}): Promise<AttendanceSessionRow> {
  const session = await queryOne<AttendanceSessionRow>(
    `INSERT INTO "servant_attendance_sessions"
       ("id", "churchId", "classId", "date", "meetingKey", "title", "notes",
        "createdBy", "updatedBy", "createdAt", "updatedAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $7, now(), now())
     ON CONFLICT ("classId", "date", "meetingKey") DO UPDATE
       SET "title" = COALESCE(EXCLUDED."title", "servant_attendance_sessions"."title"),
           "notes" = COALESCE(EXCLUDED."notes", "servant_attendance_sessions"."notes"),
           "updatedBy" = EXCLUDED."updatedBy",
           "updatedAt" = now()
     RETURNING "id", "churchId", "classId", "date"::text AS "date", "meetingKey",
               "title", "notes", "createdBy", "updatedBy", "createdAt", "updatedAt"`,
    [
      input.churchId,
      input.classId,
      input.date,
      input.meetingKey,
      normalizeMeetingTitle(input.title),
      normalizeMeetingTitle(input.notes, 500),
      input.actorId,
    ],
  );
  if (!session) throw new Error('Failed to create servant attendance session');
  return session;
}

export function attendanceRate(present: number, late: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round(((present + late) / total) * 1000) / 10;
}
