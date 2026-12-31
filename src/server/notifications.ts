import { query, queryOne } from './db';

export type NotificationType =
  | 'follow_up_assigned'
  | 'follow_up_overdue'
  | 'follow_up_completed'
  | 'attendance_alert'
  | 'church_code'
  | 'class_problem_new'
  | 'news_published'
  | 'video_post_published'
  | 'church_announcement'
  | 'synaxarium_daily'
  | 'news_post_class'
  | 'news_comment_new'
  | 'news_report_new'
  | 'role_decision';

export interface NotificationPreferences {
  followUpAssigned: boolean;
  followUpOverdue: boolean;
  followUpCompleted: boolean;
  attendanceAlert: boolean;
  churchCode: boolean;
  /** Master switch for device push notifications. */
  pushEnabled: boolean;
  /** Push when a new announcement/post is published. */
  newsPublished: boolean;
  /** Push for the weekly Friday reminder. */
  weeklyReminder: boolean;
  /** In-app and push notification for a new class problem assigned to me. */
  classProblems: boolean;
  /** Daily Synaxarium reminder (requires migration 018). */
  synaxarium: boolean;
  /** Defer device push during quiet hours (requires migration 018). */
  quietHoursEnabled: boolean;
  /** 0–23 in the church timezone. */
  quietHoursStart: number;
  /** 0–23 in the church timezone. */
  quietHoursEnd: number;
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  followUpAssigned: true,
  followUpOverdue: true,
  followUpCompleted: true,
  attendanceAlert: true,
  churchCode: true,
  pushEnabled: true,
  newsPublished: true,
  weeklyReminder: true,
  classProblems: true,
  synaxarium: true,
  quietHoursEnabled: false,
  quietHoursStart: 22,
  quietHoursEnd: 7,
};

const TYPE_TO_PREFERENCE: Record<NotificationType, keyof NotificationPreferences> = {
  follow_up_assigned: 'followUpAssigned',
  follow_up_overdue: 'followUpOverdue',
  follow_up_completed: 'followUpCompleted',
  attendance_alert: 'attendanceAlert',
  church_code: 'churchCode',
  class_problem_new: 'classProblems',
  news_published: 'newsPublished',
  video_post_published: 'newsPublished',
  church_announcement: 'newsPublished',
  synaxarium_daily: 'synaxarium',
  news_post_class: 'newsPublished',
  news_comment_new: 'newsPublished',
  news_report_new: 'classProblems',
  role_decision: 'churchCode',
};

export interface PreferenceColumns {
  synaxarium: boolean;
  quietHours: boolean;
}

let preferenceColumnsPromise: Promise<PreferenceColumns> | null = null;
let localeColumnPromise: Promise<boolean> | null = null;

function hasUserLocaleColumn(): Promise<boolean> {
  if (!localeColumnPromise) {
    localeColumnPromise = queryOne<{ present: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = current_schema()
                        AND table_name = 'users' AND column_name = 'locale') AS present`,
    )
      .then((row) => Boolean(row?.present))
      .catch(() => false);
  }
  return localeColumnPromise;
}

export function resetNotificationPreferenceCacheForTests(): void {
  preferenceColumnsPromise = null;
  localeColumnPromise = null;
}

/** Migration 018 is optional at runtime; detect its preference columns once. */
function preferenceColumns(): Promise<PreferenceColumns> {
  if (!preferenceColumnsPromise) {
    preferenceColumnsPromise = queryOne<{ synaxarium: boolean; quiet_hours: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema()
                   AND table_name = 'notification_preferences'
                   AND column_name = 'synaxarium') AS synaxarium,
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema()
                   AND table_name = 'notification_preferences'
                   AND column_name = 'quietHoursEnabled') AS quiet_hours`,
    )
      .then((row) => ({ synaxarium: Boolean(row?.synaxarium), quietHours: Boolean(row?.quiet_hours) }))
      .catch(() => ({ synaxarium: false, quietHours: false }));
  }
  return preferenceColumnsPromise;
}

export function notificationPreferenceCapabilities(): Promise<PreferenceColumns> {
  return preferenceColumns();
}

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const caps = await preferenceColumns();
  const row = await queryOne<Partial<NotificationPreferences>>(
    `SELECT "followUpAssigned", "followUpOverdue", "followUpCompleted", "attendanceAlert", "churchCode",
            "pushEnabled", "newsPublished", "weeklyReminder", "classProblems"
            ${caps.synaxarium ? ', "synaxarium"' : ''}
            ${caps.quietHours ? ', "quietHoursEnabled", "quietHoursStart", "quietHoursEnd"' : ''}
     FROM "notification_preferences" WHERE "userId" = $1 LIMIT 1`,
    [userId],
  );
  return { ...DEFAULT_PREFERENCES, ...(row ?? {}) };
}

export async function updateNotificationPreferences(
  userId: string,
  patch: Partial<NotificationPreferences>,
): Promise<NotificationPreferences> {
  const caps = await preferenceColumns();
  const current = await getNotificationPreferences(userId);
  const next = { ...current, ...patch };

  const columns = [
    'userId',
    'followUpAssigned',
    'followUpOverdue',
    'followUpCompleted',
    'attendanceAlert',
    'churchCode',
    'pushEnabled',
    'newsPublished',
    'weeklyReminder',
    'classProblems',
    ...(caps.synaxarium ? ['synaxarium'] : []),
    ...(caps.quietHours ? ['quietHoursEnabled', 'quietHoursStart', 'quietHoursEnd'] : []),
    'updatedAt',
  ];
  const values: unknown[] = [
    userId,
    next.followUpAssigned,
    next.followUpOverdue,
    next.followUpCompleted,
    next.attendanceAlert,
    next.churchCode,
    next.pushEnabled,
    next.newsPublished,
    next.weeklyReminder,
    next.classProblems,
    ...(caps.synaxarium ? [next.synaxarium] : []),
    ...(caps.quietHours
      ? [next.quietHoursEnabled, next.quietHoursStart, next.quietHoursEnd]
      : []),
  ];
  const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');
  const updateSet = columns
    .filter((column) => column !== 'userId')
    .map((column) =>
      column === 'updatedAt' ? `"updatedAt" = now()` : `"${column}" = EXCLUDED."${column}"`,
    )
    .join(', ');

  await query(
    `INSERT INTO "notification_preferences" (${columns.map((c) => `"${c}"`).join(', ')})
     VALUES (${placeholders}, now())
     ON CONFLICT ("userId") DO UPDATE SET ${updateSet}`,
    values,
  );
  return next;
}

export interface NotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Safe same-origin deep link opened by the notification and its push. */
  link?: string | null;
  dedupeKey?: string | null;
}

/**
 * Insert one in-app notification. Preference checks and dedupe happen inside
 * SQL so concurrent evaluations cannot create duplicates.
 */
export async function createNotification(input: NotificationInput): Promise<boolean> {
  const preference = TYPE_TO_PREFERENCE[input.type];
  // Synaxarium notifications arrive with migration 018. Before it is applied,
  // skip them instead of failing the caller on an unknown column/type.
  if (input.type === 'synaxarium_daily') {
    const caps = await preferenceColumns();
    if (!caps.synaxarium) return false;
  }
  const rows = await query<{ id: string }>(
    `INSERT INTO "notifications"
       ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
     SELECT uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, now()
     WHERE NOT EXISTS (
       SELECT 1 FROM "notification_preferences" p
       WHERE p."userId" = $1 AND p."${preference}" = false
     )
     ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
     RETURNING "id"`,
    [
      input.userId,
      input.type,
      input.title.slice(0, 180),
      input.body ?? null,
      input.entityType ?? null,
      input.entityId ?? null,
      input.link ?? null,
      input.dedupeKey ?? null,
    ],
  );
  return rows.length > 0;
}

async function userIdForServant(servantId: string | null | undefined): Promise<string | null> {
  if (!servantId) return null;
  const row = await queryOne<{ id: string }>(
    `SELECT u."id"
     FROM "servants" s
     JOIN "users" u ON u."id" = s."userId"
     WHERE s."id" = $1
     LIMIT 1`,
    [servantId],
  );
  return row?.id ?? null;
}

export async function managerUserIds(): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `SELECT "id" FROM "users" WHERE "role" IN ('admin', 'priest')`,
  );
  return rows.map((row) => row.id);
}

export async function classUserIds(classId: string | null | undefined): Promise<string[]> {
  if (!classId) return managerUserIds();
  const rows = await query<{ id: string }>(
    `SELECT DISTINCT u."id"
     FROM "servants_classes" sc
     JOIN "servants" s ON s."id" = sc."servantsId"
     JOIN "users" u ON u."id" = s."userId"
     WHERE sc."classesId" = $1
     UNION
     SELECT "id" FROM "users" WHERE "role" IN ('admin', 'priest')`,
    [classId],
  );
  return rows.map((row) => row.id);
}

/**
 * Notify the assigned servant when possible, and always include managers so a
 * case cannot silently disappear when the servant has no linked user account.
 */
export async function notifyFollowUpStakeholders(input: {
  type: NotificationType;
  title: string;
  body: string;
  followUpId: string;
  servantId: string | null;
  classId: string | null;
  dedupeKey: string;
}): Promise<number> {
  const recipients = new Set<string>();
  const assignee = await userIdForServant(input.servantId);
  if (assignee) recipients.add(assignee);
  for (const managerId of await managerUserIds()) recipients.add(managerId);
  if (recipients.size === 0) {
    for (const classUser of await classUserIds(input.classId)) recipients.add(classUser);
  }

  let created = 0;
  for (const userId of recipients) {
    const inserted = await createNotification({
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      entityType: 'follow_up',
      entityId: input.followUpId,
      dedupeKey: input.dedupeKey,
    });
    if (inserted) created += 1;
  }
  return created;
}

export async function notifyAttendanceAlert(input: {
  classId: string;
  childId: string;
  childName: string;
  date: string;
  absences: number;
  threshold: number;
}): Promise<number> {
  const recipients = await classUserIds(input.classId);
  let created = 0;
  for (const userId of recipients) {
    const inserted = await createNotification({
      userId,
      type: 'attendance_alert',
      title: `تنبيه حضور: ${input.childName}`,
      body: `تم تسجيل غياب في ${input.date}، ليصبح إجمالي الغياب ${input.absences} مرة خلال الفترة (الحد المفعّل: ${input.threshold}).`,
      entityType: 'child',
      entityId: input.childId,
      dedupeKey: `attendance-absent:${input.childId}:${input.date}`,
    });
    if (inserted) created += 1;
  }
  return created;
}

/**
 * Create in-app notifications for all active church users (except the author)
 * when a new announcement/post is published. Respects `newsPublished` preference.
 */
export async function notifyNewsPublishedInApp(input: {
  postId: string;
  title?: string | null;
  authorId?: string | null;
  type?: 'news_published' | 'video_post_published' | 'church_announcement';
  /**
   * Limit the audience to these accounts (the readers of the post's service).
   * `null`/omitted keeps the church-wide behaviour of single-service churches.
   */
  recipientIds?: string[] | null;
}): Promise<number> {
  const type = input.type ?? 'news_published';
  const localeSupported = await hasUserLocaleColumn();
  const locale = localeSupported ? `COALESCE(u."locale", 'ar')` : `'ar'::text`;
  const rows = await query<{ id: string }>(
    `INSERT INTO "notifications"
       ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
     SELECT uuid_generate_v4(), u."id", $3, 
       CASE WHEN ${locale} = 'en' THEN
         CASE $3
           WHEN 'video_post_published' THEN 'New church video post'
           WHEN 'church_announcement' THEN 'Important church announcement'
           ELSE 'New church post'
         END
       ELSE
         CASE $3
           WHEN 'video_post_published' THEN 'فيديو جديد من الكنيسة'
           WHEN 'church_announcement' THEN 'إعلان مهم من الكنيسة'
           ELSE 'منشور جديد من الكنيسة'
         END
       END || CASE WHEN $1::text IS NULL OR $1 = '' THEN '' ELSE ': ' || $1 END,
       CASE WHEN ${locale} = 'en'
         THEN CASE $3 WHEN 'video_post_published' THEN 'A new video post is available.' ELSE 'A new church post is available.' END
         ELSE CASE $3 WHEN 'video_post_published' THEN 'نُشر فيديو جديد. افتح التطبيق لمشاهدته.' ELSE 'نُشر إعلان جديد. افتح التطبيق للاطلاع على التفاصيل.' END
       END,
       'news', $2::uuid, '/news', $4, now()
     FROM "users" u
     LEFT JOIN "notification_preferences" p ON p."userId" = u."id"
     WHERE u."isActive" = true
       -- "users_role_enum" has no 'system' label; comparing the enum column
       -- with that literal aborts the whole statement (invalid input value).
       -- Casting to text keeps the exclusion safe if the enum grows later.
       AND u."role"::text <> 'system'
       AND ($5::uuid IS NULL OR u."id" <> $5::uuid)
       AND COALESCE(p."newsPublished", true) = true
       AND ($6::uuid[] IS NULL OR u."id" = ANY($6::uuid[]))
     ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
     RETURNING "id"`,
    [
      input.title?.trim().slice(0, 120) || null,
      input.postId,
      type,
      `news:${input.postId}`,
      input.authorId ?? null,
      input.recipientIds ?? null,
    ],
  );
  return rows.length;
}

/** Create one localized, deduplicated in-app reminder per eligible church member. */
export async function notifySynaxariumDaily(input: {
  copticKey: string;
  titleAr: string;
  titleEn?: string | null;
  copticDateAr: string;
  copticDateEn: string;
  summaryAr?: string | null;
  summaryEn?: string | null;
}): Promise<number> {
  const caps = await preferenceColumns();
  if (!caps.synaxarium) return 0;
  const localeSupported = await hasUserLocaleColumn();
  const locale = localeSupported ? `COALESCE(u."locale", 'ar')` : `'ar'::text`;
  const titleAr =
    `تذكار اليوم: ${input.titleAr.trim().slice(0, 100)} · ${input.copticDateAr.slice(0, 60)}`.slice(
      0,
      180,
    );
  const titleEn =
    `Today in the Synaxarium: ${(input.titleEn?.trim() || input.titleAr.trim()).slice(0, 100)} · ${input.copticDateEn.slice(0, 60)}`.slice(
      0,
      180,
    );
  const summaryAr =
    input.summaryAr?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || '';
  const summaryEn =
    input.summaryEn?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || '';
  const rows = await query<{ id: string }>(
    `INSERT INTO "notifications"
       ("id", "userId", "type", "title", "body", "entityType", "link", "dedupeKey", "createdAt")
     SELECT uuid_generate_v4(), u."id", 'synaxarium_daily',
       CASE WHEN ${locale} = 'en' THEN $2 ELSE $1 END,
       CASE WHEN ${locale} = 'en' THEN COALESCE(NULLIF($4, ''), 'Open the app to read today’s commemoration.')
            ELSE COALESCE(NULLIF($3, ''), 'افتح التطبيق لقراءة تذكار اليوم.') END,
       'synaxarium', '/notifications', $5, now()
     FROM "users" u
     LEFT JOIN "notification_preferences" p ON p."userId" = u."id"
     WHERE u."isActive" = true
       AND u."role"::text <> 'system'
       AND COALESCE(p."synaxarium", true) = true
     ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
     RETURNING "id"`,
    [
      titleAr,
      titleEn,
      summaryAr,
      summaryEn,
      `synaxarium:${input.copticKey}`,
    ],
  );
  return rows.length;
}
