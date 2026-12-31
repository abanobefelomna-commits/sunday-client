import {
  DEFAULT_REMINDER_SETTINGS,
  FCM_MAX_TOKENS_PER_REQUEST,
  buildPushPayload,
  isPermanentFcmError,
  newsDedupeKey,
  problemDedupeKey,
  reminderSlot,
  weeklyDedupeKey,
  type DevicePlatform,
  type PushKind,
  type ReminderSettings,
} from './core';

export interface PushDb {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
}

export type AudiencePreference = 'newsPublished' | 'weeklyReminder' | 'classProblems' | 'synaxarium';

export interface RegisterTokenInput {
  userId: string;
  churchId: string;
  token: string;
  platform: DevicePlatform;
  deviceId: string | null;
}

export interface DeliveryPatch {
  status: 'sent' | 'partial' | 'failed' | 'skipped';
  targetCount: number;
  sentCount: number;
  failedCount: number;
  invalidatedCount: number;
  errorSummary?: string | null;
}

export interface PushStore {
  registerToken(input: RegisterTokenInput): Promise<void>;
  removeToken(userId: string, token: string): Promise<boolean>;
  claimDelivery(input: {
    churchId: string;
    scope: 'user' | 'news' | 'weekly' | 'problem' | 'synaxarium';
    dedupeKey: string | null;
  }): Promise<string | null>;
  finishDelivery(id: string, patch: DeliveryPatch): Promise<void>;
  activeTokens(
    churchId: string,
    userIds: string[],
    preference?: AudiencePreference | null,
    timeZone?: string | null,
  ): Promise<string[]>;
  invalidateTokens(churchId: string, tokens: string[], reason: string): Promise<number>;
  audience(churchId: string, preference: AudiencePreference): Promise<string[]>;
  getSettings(churchId: string): Promise<ReminderSettings>;
  saveSettings(churchId: string, settings: ReminderSettings): Promise<void>;
}

export interface MessagingResponse {
  success: boolean;
  error?: { code?: string };
}

export interface MessagingLike {
  sendEachForMulticast(message: {
    tokens: string[];
    notification: { title: string; body: string };
    data?: Record<string, string>;
    webpush?: { fcmOptions?: { link?: string } };
  }): Promise<{
    successCount: number;
    failureCount: number;
    responses: MessagingResponse[];
  }>;
}

export interface PushLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
}

export interface PushDeps {
  store: PushStore;
  messaging: MessagingLike;
  now?: () => Date;
  /** Optional sink so delivery outcomes are testable; defaults to console. */
  log?: PushLogger;
}

const defaultPushLog: PushLogger = {
  info(message, meta) {
    if (meta) console.info(`[push] ${message}`, meta);
    else console.info(`[push] ${message}`);
  },
  warn(message, meta) {
    if (meta) console.warn(`[push] ${message}`, meta);
    else console.warn(`[push] ${message}`);
  },
};

export interface SendResult {
  status: 'sent' | 'partial' | 'failed' | 'skipped';
  targetCount: number;
  sent: number;
  failed: number;
  invalidated: number;
  reason?: string;
}

const PREFERENCE_COLUMNS: Record<AudiencePreference, string> = {
  newsPublished: '"newsPublished"',
  weeklyReminder: '"weeklyReminder"',
  classProblems: '"classProblems"',
  synaxarium: '"synaxarium"',
};

function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

/**
 * Production store. Every dynamic value is a bound parameter; the only
 * interpolated identifiers come from a closed whitelist.
 */
export function createPushStore(db: PushDb): PushStore {
  let quietHoursColumns: Promise<boolean> | null = null;
  const hasQuietHours = (): Promise<boolean> => {
    if (!quietHoursColumns) {
      quietHoursColumns = db
        .queryOne<{ present: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'notification_preferences'
               AND column_name = 'quietHoursEnabled'
           ) AS present`,
        )
        .then((row) => Boolean(row?.present))
        .catch(() => false);
    }
    return quietHoursColumns;
  };

  return {
    async registerToken(input) {
      // A physical browser/device holds one token. Reassigning it must revoke
      // any previous owner so a shared device cannot receive another account.
      await db.query(
        `UPDATE "push_device_tokens"
         SET "enabled" = false, "invalidatedAt" = now(),
             "invalidReason" = 'reassigned', "updatedAt" = now()
         WHERE "token" = $1 AND "userId" <> $2`,
        [input.token, input.userId],
      );
      if (input.deviceId) {
        await db.query(
          `UPDATE "push_device_tokens"
           SET "enabled" = false, "invalidatedAt" = now(),
               "invalidReason" = 'rotated', "updatedAt" = now()
           WHERE "userId" = $1 AND "churchId" = $2
             AND "deviceId" = $3 AND "token" <> $4
             AND "enabled" = true`,
          [input.userId, input.churchId, input.deviceId, input.token],
        );
      }
      await db.query(
        `INSERT INTO "push_device_tokens"
           ("id", "userId", "churchId", "token", "platform", "deviceId",
            "enabled", "lastSeenAt", "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, true, now(), now(), now())
         ON CONFLICT ("token") DO UPDATE SET
           "userId" = EXCLUDED."userId",
           "churchId" = EXCLUDED."churchId",
           "platform" = EXCLUDED."platform",
           "deviceId" = EXCLUDED."deviceId",
           "enabled" = true,
           "invalidatedAt" = NULL,
           "invalidReason" = NULL,
           "lastSeenAt" = now(),
           "updatedAt" = now()`,
        [input.userId, input.churchId, input.token, input.platform, input.deviceId],
      );
    },

    async removeToken(userId, token) {
      const rows = await db.query<{ token: string }>(
        `DELETE FROM "push_device_tokens"
         WHERE "userId" = $1 AND "token" = $2
         RETURNING "token"`,
        [userId, token],
      );
      return rows.length > 0;
    },

    async claimDelivery(input) {
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO "push_delivery_logs"
           ("id", "churchId", "scope", "status", "dedupeKey", "createdAt")
         VALUES (uuid_generate_v4(), $1, $2, 'sending', $3, now())
         ON CONFLICT ("churchId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
         RETURNING "id"`,
        [input.churchId, input.scope, input.dedupeKey],
      );
      return inserted[0]?.id ?? null;
    },

    async finishDelivery(id, patch) {
      await db.query(
        `UPDATE "push_delivery_logs"
         SET "status" = $2, "targetCount" = $3, "sentCount" = $4,
             "failedCount" = $5, "invalidatedCount" = $6, "errorSummary" = $7
         WHERE "id" = $1`,
        [
          id,
          patch.status,
          patch.targetCount,
          patch.sentCount,
          patch.failedCount,
          patch.invalidatedCount,
          patch.errorSummary ?? null,
        ],
      );
    },

    async activeTokens(churchId, userIds, preference, timeZone) {
      if (userIds.length === 0) return [];
      // Respect both the master push switch and the topic preference. Without
      // this filter a priest who disabled notifications would still receive a
      // device push for a new issue.
      const preferenceFilter = preference
        ? `AND COALESCE(p.${PREFERENCE_COLUMNS[preference]}, true) = true`
        : '';

      // Quiet hours are evaluated by the database clock in the church's own
      // timezone (never the server's). The columns arrive with migration 018;
      // before that the filter is omitted so delivery keeps working.
      const quiet = await hasQuietHours();
      const quietFilter = quiet
        ? `AND NOT (
             COALESCE(p."quietHoursEnabled", false) = true
             AND CASE
               WHEN p."quietHoursStart" < p."quietHoursEnd" THEN
                 EXTRACT(HOUR FROM (now() AT TIME ZONE $3)) >= p."quietHoursStart"
                 AND EXTRACT(HOUR FROM (now() AT TIME ZONE $3)) < p."quietHoursEnd"
               ELSE
                 EXTRACT(HOUR FROM (now() AT TIME ZONE $3)) >= p."quietHoursStart"
                 OR EXTRACT(HOUR FROM (now() AT TIME ZONE $3)) < p."quietHoursEnd"
             END
           )`
        : '';

      const params: unknown[] = [churchId, userIds];
      if (quiet) params.push(timeZone || 'Africa/Cairo');

      const rows = await db.query<{ token: string }>(
        `SELECT t."token"
         FROM "push_device_tokens" t
         JOIN "users" u ON u."id" = t."userId"
         LEFT JOIN "notification_preferences" p ON p."userId" = u."id"
         WHERE t."churchId" = $1
           AND t."userId" = ANY($2::uuid[])
           AND t."enabled" = true
           AND t."invalidatedAt" IS NULL
           AND u."isActive" = true
           AND COALESCE(p."pushEnabled", true) = true
           ${preferenceFilter}
           ${quietFilter}
         LIMIT 5000`,
        params,
      );
      return rows.map((row) => row.token);
    },

    async invalidateTokens(churchId, tokens, reason) {
      if (tokens.length === 0) return 0;
      const rows = await db.query<{ token: string }>(
        `UPDATE "push_device_tokens"
         SET "enabled" = false, "invalidatedAt" = now(),
             "invalidReason" = $3, "updatedAt" = now()
         WHERE "churchId" = $1 AND "token" = ANY($2::text[])
         RETURNING "token"`,
        [churchId, tokens, reason],
      );
      return rows.length;
    },

    async audience(churchId, preference) {
      const column = PREFERENCE_COLUMNS[preference];
      const rows = await db.query<{ id: string }>(
        `SELECT u."id"
         FROM "users" u
         LEFT JOIN "notification_preferences" p ON p."userId" = u."id"
         WHERE u."isActive" = true
           AND COALESCE(p."pushEnabled", true) = true
           AND COALESCE(p.${column}, true) = true
           -- The role column is a Postgres enum without a 'system' label; a
           -- bare comparison would fail the entire audience query.
           AND u."role"::text <> 'system'
         LIMIT 5000`,
        [],
      );
      return rows.map((row) => row.id);
    },

    async getSettings(churchId) {
      const row = await db.queryOne<{
        enabled: boolean;
        dayOfWeek: number;
        hour: number;
        minute: number;
        timezone: string;
      }>(
        `SELECT "enabled", "dayOfWeek", "hour", "minute", "timezone"
         FROM "notification_settings" WHERE "churchId" = $1 LIMIT 1`,
        [churchId],
      );
      if (!row) return { ...DEFAULT_REMINDER_SETTINGS };
      return {
        enabled: row.enabled,
        dayOfWeek: row.dayOfWeek,
        hour: row.hour,
        minute: row.minute,
        timezone: row.timezone,
      };
    },

    async saveSettings(churchId, settings) {
      await db.query(
        `INSERT INTO "notification_settings"
           ("churchId", "enabled", "dayOfWeek", "hour", "minute", "timezone", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT ("churchId") DO UPDATE SET
           "enabled" = EXCLUDED."enabled",
           "dayOfWeek" = EXCLUDED."dayOfWeek",
           "hour" = EXCLUDED."hour",
           "minute" = EXCLUDED."minute",
           "timezone" = EXCLUDED."timezone",
           "updatedAt" = now()`,
        [
          churchId,
          settings.enabled,
          settings.dayOfWeek,
          settings.hour,
          settings.minute,
          settings.timezone,
        ],
      );
    },
  };
}

export async function sendPushToUsers(
  input: {
    churchId: string;
    userIds: string[];
    kind: PushKind;
    scope: 'user' | 'news' | 'weekly' | 'problem' | 'synaxarium';
    dedupeKey: string | null;
    link?: string;
    /** Short approved Synaxarium title; never arbitrary post or profile text. */
    notificationBody?: string;
    /** Topic preference checked in addition to the master push switch. */
    preference?: AudiencePreference;
    /** Church timezone used to evaluate quiet hours. */
    timeZone?: string | null;
  },
  deps: PushDeps,
): Promise<SendResult> {
  const payload = buildPushPayload(input.kind, input.link, input.notificationBody);
  const log = deps.log ?? defaultPushLog;
  const claimId = await deps.store.claimDelivery({
    churchId: input.churchId,
    scope: input.scope,
    dedupeKey: input.dedupeKey,
  });
  if (!claimId) {
    log.info('delivery skipped', { scope: input.scope, reason: 'duplicate' });
    return {
      status: 'skipped',
      targetCount: 0,
      sent: 0,
      failed: 0,
      invalidated: 0,
      reason: 'duplicate',
    };
  }

  try {
    const tokens = await deps.store.activeTokens(
      input.churchId,
      input.userIds,
      input.preference ?? null,
      input.timeZone ?? 'Africa/Cairo',
    );
    if (tokens.length === 0) {
      await deps.store.finishDelivery(claimId, {
        status: 'skipped',
        targetCount: 0,
        sentCount: 0,
        failedCount: 0,
        invalidatedCount: 0,
        errorSummary: 'no_tokens',
      });
      log.info('delivery skipped', { scope: input.scope, reason: 'no_tokens' });
      return {
        status: 'skipped',
        targetCount: 0,
        sent: 0,
        failed: 0,
        invalidated: 0,
        reason: 'no_tokens',
      };
    }

    let sent = 0;
    let failed = 0;
    let invalidated = 0;
    const failureCodes: string[] = [];

    for (const batch of chunk(tokens, FCM_MAX_TOKENS_PER_REQUEST)) {
      try {
        const response = await deps.messaging.sendEachForMulticast({
          tokens: batch,
          notification: payload.notification,
          data: payload.data,
          webpush: { fcmOptions: { link: payload.link } },
        });
        sent += response.successCount;
        failed += response.failureCount;
        const deadTokens: string[] = [];
        response.responses.forEach((result, index) => {
          if (!result.success) {
            // Keep the first provider code for the delivery log. Codes are
            // safe to persist; messages and tokens are not.
            if (result.error?.code && failureCodes.length === 0) {
              failureCodes.push(result.error.code);
            }
            if (isPermanentFcmError(result.error?.code)) {
              const token = batch[index];
              if (token) deadTokens.push(token);
            }
          }
        });
        if (deadTokens.length > 0) {
          invalidated += await deps.store.invalidateTokens(
            input.churchId,
            deadTokens,
            'unregistered',
          );
        }
      } catch (error) {
        // A transport failure is retried by the next scheduled run; it must
        // never invalidate a healthy token or leak provider details to logs.
        failed += batch.length;
        log.warn('fcm batch failed', {
          scope: input.scope,
          batchSize: batch.length,
          errorName: error instanceof Error ? error.name : 'unknown',
        });
      }
    }

    const status: SendResult['status'] =
      failed === 0 ? 'sent' : sent > 0 ? 'partial' : 'failed';
    const errorSummary =
      failed > 0 ? `fcm:${failureCodes[0] ?? 'unknown'}`.slice(0, 200) : null;
    await deps.store.finishDelivery(claimId, {
      status,
      targetCount: tokens.length,
      sentCount: sent,
      failedCount: failed,
      invalidatedCount: invalidated,
      errorSummary,
    });
    const meta = {
      scope: input.scope,
      status,
      target: tokens.length,
      sent,
      failed,
      invalidated,
    };
    if (status === 'sent') log.info('delivery sent', meta);
    else log.warn('delivery failed', { ...meta, error: errorSummary });
    return { status, targetCount: tokens.length, sent, failed, invalidated };
  } catch (error) {
    await deps.store.finishDelivery(claimId, {
      status: 'failed',
      targetCount: 0,
      sentCount: 0,
      failedCount: 0,
      invalidatedCount: 0,
      errorSummary: 'delivery_error',
    });
    log.warn('delivery error', {
      scope: input.scope,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    return {
      status: 'failed',
      targetCount: 0,
      sent: 0,
      failed: 0,
      invalidated: 0,
      reason: 'delivery_error',
    };
  }
}

export async function sendNewsPublished(
  input: {
    churchId: string;
    postId: string;
    excludeUserId?: string | null;
    timeZone?: string | null;
    kind?: 'news' | 'video' | 'announcement';
    /** Readers of the post's service; null/omitted keeps church-wide delivery. */
    recipientIds?: string[] | null;
  },
  deps: PushDeps,
): Promise<SendResult> {
  const allUserIds = await deps.store.audience(input.churchId, 'newsPublished');
  const allowed = input.recipientIds ? new Set(input.recipientIds) : null;
  const userIds = (allowed ? allUserIds.filter((id) => allowed.has(id)) : allUserIds).filter(
    (id) => !input.excludeUserId || id !== input.excludeUserId,
  );
  return sendPushToUsers(
    {
      churchId: input.churchId,
      userIds,
      kind: input.kind ?? 'news',
      scope: 'news',
      dedupeKey: newsDedupeKey(input.churchId, input.postId),
      link: '/news',
      timeZone: input.timeZone ?? null,
    },
    deps,
  );
}

export async function sendSynaxariumPush(
  input: {
    churchId: string;
    copticKey: string;
    titleAr?: string | null;
    copticDateAr?: string | null;
    summaryAr?: string | null;
    timeZone?: string | null;
  },
  deps: PushDeps,
): Promise<SendResult> {
  const userIds = await deps.store.audience(input.churchId, 'synaxarium');
  return sendPushToUsers(
    {
      churchId: input.churchId,
      userIds,
      kind: 'synaxarium',
      scope: 'synaxarium',
      dedupeKey: `synaxarium:${input.churchId}:${input.copticKey}`,
      link: '/notifications',
      notificationBody: [
        input.titleAr?.trim(),
        input.copticDateAr?.trim(),
        input.summaryAr?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100),
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 180) || undefined,
      preference: 'synaxarium',
      timeZone: input.timeZone ?? null,
    },
    deps,
  );
}

export async function sendWeeklyReminder(
  input: { churchId: string; force?: boolean },
  deps: PushDeps,
): Promise<SendResult & { slotKey?: string; localHour?: number }> {
  const settings = await deps.store.getSettings(input.churchId);
  const now = deps.now ? deps.now() : new Date();
  const slot = reminderSlot(now, settings);
  if (!settings.enabled) {
    return {
      status: 'skipped',
      targetCount: 0,
      sent: 0,
      failed: 0,
      invalidated: 0,
      reason: 'disabled',
      slotKey: slot.slotKey,
      localHour: slot.localHour,
    };
  }
  if (!slot.due && !input.force) {
    return {
      status: 'skipped',
      targetCount: 0,
      sent: 0,
      failed: 0,
      invalidated: 0,
      reason: 'not_due',
      slotKey: slot.slotKey,
      localHour: slot.localHour,
    };
  }
  const userIds = await deps.store.audience(input.churchId, 'weeklyReminder');
  const result = await sendPushToUsers(
    {
      churchId: input.churchId,
      userIds,
      kind: 'weekly',
      scope: 'weekly',
      dedupeKey: weeklyDedupeKey(input.churchId, slot.slotKey),
      link: '/dashboard',
      timeZone: settings.timezone,
    },
    deps,
  );
  return { ...result, slotKey: slot.slotKey, localHour: slot.localHour };
}

export async function sendClassProblemPush(
  input: {
    churchId: string;
    problemId: string;
    classId: string;
    priestUserIds: string[];
    timeZone?: string | null;
  },
  deps: PushDeps,
): Promise<SendResult> {
  if (input.priestUserIds.length === 0) {
    return { status: 'skipped', targetCount: 0, sent: 0, failed: 0, invalidated: 0, reason: 'no_recipients' };
  }
  return sendPushToUsers(
    {
      churchId: input.churchId,
      userIds: input.priestUserIds,
      kind: 'problem',
      scope: 'problem',
      dedupeKey: problemDedupeKey(input.churchId, input.problemId),
      link: `/classes/${input.classId}/problems?problem=${input.problemId}`,
      preference: 'classProblems',
      timeZone: input.timeZone ?? null,
    },
    deps,
  );
}
export async function sendTestPush(
  input: { churchId: string; userId: string },
  deps: PushDeps,
): Promise<SendResult> {
  const now = deps.now ? deps.now() : new Date();
  const minuteKey = Math.floor(now.getTime() / 60_000);
  return sendPushToUsers(
    {
      churchId: input.churchId,
      userIds: [input.userId],
      kind: 'test',
      scope: 'user',
      dedupeKey: `test:${input.userId}:${minuteKey}`,
      link: '/notifications',
    },
    deps,
  );
}
