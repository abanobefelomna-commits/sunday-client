import { query, queryOne } from './db';
import { copticDateFor, localDateKey, type CopticDate } from '@/app/lib/coptic-date';

/**
 * Coptic Synaxarium.
 *
 * Content is never generated or invented by the application. A church editor
 * enters the text from an approved source, and members only ever see rows whose
 * status is `approved`. Nothing is seeded.
 *
 * The tables arrive with migration 018. Until it is applied every read returns
 * "unavailable" instead of throwing, so the rest of the app keeps working.
 */

export type SynaxariumStatus = 'draft' | 'approved' | 'archived';

export interface SynaxariumEntry {
  id: string;
  copticMonth: number;
  copticDay: number;
  titleAr: string;
  titleEn: string | null;
  bodyAr: string;
  bodyEn: string | null;
  source: string | null;
  status: SynaxariumStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SynaxariumReview {
  id: string;
  entryId: string;
  action: 'created' | 'updated' | 'approved' | 'archived';
  actorId: string | null;
  note: string | null;
  createdAt: string;
}

let availablePromise: Promise<boolean> | null = null;

export function resetSynaxariumAvailabilityForTests(): void {
  availablePromise = null;
}

export function synaxariumAvailable(): Promise<boolean> {
  if (!availablePromise) {
    availablePromise = queryOne<{ present: boolean }>(
      `SELECT to_regclass('synaxarium_entries') IS NOT NULL AS present`,
    )
      .then((row) => Boolean(row?.present))
      .catch(() => false);
  }
  return availablePromise;
}

export interface TodaySynaxarium {
  coptic: CopticDate;
  /** Gregorian day and expiry computed with the church's timezone. */
  dateKey: string;
  expiresAt: string;
  expiresInMs: number;
  /** Approved entries for the church's local Coptic day. */
  entries: SynaxariumEntry[];
  available: boolean;
}

export async function getSynaxariumForDate(
  timeZone: string,
  date: Date = new Date(),
): Promise<TodaySynaxarium> {
  const coptic = copticDateFor(date, timeZone);
  const dateKey = localDateKey(date, timeZone);
  const expires = nextLocalMidnight(date, timeZone);
  const expiresAt = expires.toISOString();
  const expiresInMs = Math.max(0, expires.getTime() - date.getTime());
  if (!(await synaxariumAvailable())) {
    return { coptic, dateKey, expiresAt, expiresInMs, entries: [], available: false };
  }
  const entries = await query<SynaxariumEntry>(
    `SELECT "id", "copticMonth", "copticDay", "titleAr", "titleEn", "bodyAr",
            "bodyEn", "source", "status", "createdAt", "updatedAt"
     FROM "synaxarium_entries"
     WHERE "copticMonth" = $1 AND "copticDay" = $2 AND "status" = 'approved'
     ORDER BY "titleAr"`,
    [coptic.month, coptic.day],
  );
  return { coptic, dateKey, expiresAt, expiresInMs, entries, available: true };
}

export function emptyTodaySynaxarium(timeZone: string, date: Date = new Date()): TodaySynaxarium {
  const expires = nextLocalMidnight(date, timeZone);
  return {
    coptic: copticDateFor(date, timeZone),
    dateKey: localDateKey(date, timeZone),
    expiresAt: expires.toISOString(),
    expiresInMs: Math.max(0, expires.getTime() - date.getTime()),
    entries: [],
    available: false,
  };
}

function nextLocalMidnight(date: Date, timeZone: string): Date {
  let safeZone = timeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: safeZone }).format(date);
  } catch {
    safeZone = 'Africa/Cairo';
  }
  const key = localDateKey(date, safeZone);
  const next = new Date(`${key}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const [year, month, day] = next.toISOString().slice(0, 10).split('-').map(Number);
  const targetAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  let candidate = targetAsUtc;

  // Correct the UTC estimate with the offset at the candidate instant. Two
  // passes also handle timezone offset changes around DST boundaries.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(candidate));
    const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const localAsUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
    candidate += targetAsUtc - localAsUtc;
  }
  return new Date(candidate);
}

export async function listSynaxariumEntries(options: {
  status?: SynaxariumStatus;
  limit?: number;
} = {}): Promise<SynaxariumEntry[]> {
  if (!(await synaxariumAvailable())) return [];
  const limit = Math.min(200, Math.max(1, options.limit ?? 100));
  const status = options.status ?? null;
  return query<SynaxariumEntry>(
    `SELECT "id", "copticMonth", "copticDay", "titleAr", "titleEn", "bodyAr",
            "bodyEn", "source", "status", "createdAt", "updatedAt"
     FROM "synaxarium_entries"
     WHERE ($1::text IS NULL OR "status" = $1)
     ORDER BY "copticMonth", "copticDay", "updatedAt" DESC
     LIMIT $2`,
    [status, limit],
  );
}

export interface SynaxariumInput {
  copticMonth: number;
  copticDay: number;
  titleAr: string;
  titleEn?: string | null;
  bodyAr: string;
  bodyEn?: string | null;
  source?: string | null;
}

function validateInput(input: SynaxariumInput): string | null {
  if (!Number.isInteger(input.copticMonth) || input.copticMonth < 1 || input.copticMonth > 13) {
    return 'شهر السنكسار غير صالح';
  }
  if (!Number.isInteger(input.copticDay) || input.copticDay < 1 || input.copticDay > 30) {
    return 'يوم السنكسار غير صالح (1–30)';
  }
  if (!input.titleAr?.trim()) return 'العنوان مطلوب';
  if (!input.bodyAr?.trim()) return 'النص مطلوب';
  if (!input.source?.trim()) return 'المصدر المعتمد مطلوب قبل إضافة التذكار';
  if (input.titleAr.length > 200) return 'العنوان أطول من الحد المسموح';
  return null;
}

export async function createSynaxariumEntry(
  input: SynaxariumInput,
  actorId: string | null,
): Promise<{ ok: true; entry: SynaxariumEntry } | { ok: false; message: string }> {
  const error = validateInput(input);
  if (error) return { ok: false, message: error };
  if (!(await synaxariumAvailable())) {
    return { ok: false, message: 'وحدة السنكسار تحتاج تحديث قاعدة البيانات (Migration 018).' };
  }

  const entry = await queryOne<SynaxariumEntry>(
    `INSERT INTO "synaxarium_entries"
       ("id", "copticMonth", "copticDay", "titleAr", "titleEn", "bodyAr", "bodyEn",
        "source", "status", "createdBy", "createdAt", "updatedAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, 'draft', $8, now(), now())
     ON CONFLICT ("copticMonth", "copticDay", "titleAr") DO NOTHING
     RETURNING "id", "copticMonth", "copticDay", "titleAr", "titleEn", "bodyAr",
               "bodyEn", "source", "status", "createdAt", "updatedAt"`,
    [
      input.copticMonth,
      input.copticDay,
      input.titleAr.trim(),
      input.titleEn?.trim() || null,
      input.bodyAr.trim(),
      input.bodyEn?.trim() || null,
      input.source?.trim() || null,
      actorId,
    ],
  );
  if (!entry) {
    return { ok: false, message: 'يوجد تذكار بنفس العنوان لهذا اليوم بالفعل' };
  }

  await addReview(entry.id, 'created', actorId, null);
  return { ok: true, entry };
}

export async function approveSynaxariumEntry(
  id: string,
  actorId: string | null,
  note?: string | null,
): Promise<SynaxariumEntry | null> {
  if (!(await synaxariumAvailable())) return null;
  const entry = await queryOne<SynaxariumEntry>(
    `UPDATE "synaxarium_entries"
     SET "status" = 'approved', "approvedBy" = $2, "approvedAt" = now(), "updatedAt" = now()
     WHERE "id" = $1 AND "status" <> 'archived' AND NULLIF(BTRIM("source"), '') IS NOT NULL
     RETURNING "id", "copticMonth", "copticDay", "titleAr", "titleEn", "bodyAr",
               "bodyEn", "source", "status", "createdAt", "updatedAt"`,
    [id, actorId],
  );
  if (entry) await addReview(entry.id, 'approved', actorId, note ?? null);
  return entry;
}

export async function archiveSynaxariumEntry(
  id: string,
  actorId: string | null,
): Promise<boolean> {
  if (!(await synaxariumAvailable())) return false;
  const entry = await queryOne<{ id: string }>(
    `UPDATE "synaxarium_entries"
     SET "status" = 'archived', "updatedAt" = now()
     WHERE "id" = $1 AND "status" <> 'archived'
     RETURNING "id"`,
    [id],
  );
  if (!entry) return false;
  await addReview(entry.id, 'archived', actorId, null);
  return true;
}

async function addReview(
  entryId: string,
  action: SynaxariumReview['action'],
  actorId: string | null,
  note: string | null,
): Promise<void> {
  try {
    await query(
      `INSERT INTO "synaxarium_reviews" ("id", "entryId", "action", "actorId", "note", "createdAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, now())`,
      [entryId, action, actorId, note],
    );
  } catch (error) {
    // The content change already committed; the audit trail is best-effort.
    console.error(
      '[synaxarium] review skipped:',
      error instanceof Error ? error.message : 'unknown',
    );
  }
}

export function synaxariumDedupeKey(churchId: string, coptic: CopticDate): string {
  return `synaxarium:${churchId}:${coptic.key}`;
}
