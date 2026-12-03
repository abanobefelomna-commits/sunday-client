import { queryOne } from './db';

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
