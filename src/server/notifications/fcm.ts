import { query, queryOne } from '../db';
import {
  canManageServantsInClass,
  canWriteClass,
  type AccessContext,
} from '../access';
import {
  getFirebaseAdminMessaging,
  isFirebaseAdminConfigured,
} from '../firebase/admin';

export type DevicePlatform = 'web' | 'android' | 'ios';
export type FcmSendScope = 'user' | 'group' | 'class' | 'church';

export const VALID_PLATFORMS: readonly DevicePlatform[] = ['web', 'android', 'ios'];

export interface FcmPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
  link?: string;
}

export interface FcmSendOptions {
  dedupeKey?: string;
  eventType?: string;
  maxAttempts?: number;
  baseDelayMs?: number;
}

export interface FcmSendResult {
  sent: number;
  failed: number;
  invalidated: number;
  skipped: boolean;
  reason?: string;
}

export interface DeviceTokenRecord {
  id: string;
  userId: string;
  churchId: string;
  deviceId: string | null;
  platform: DevicePlatform;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessagingSendResponse {
  success: boolean;
  error?: { code?: string; message?: string };
}

export interface MessagingBatchResponse {
  successCount: number;
  failureCount: number;
  responses: MessagingSendResponse[];
}

export interface MessagingLike {
  sendEachForMulticast(message: {
    tokens: string[];
    notification: { title: string; body: string };
    data?: Record<string, string>;
  }): Promise<MessagingBatchResponse>;
}

export interface FcmDbAdapter {
  query: typeof query;
  queryOne: typeof queryOne;
}

export interface FcmDeps {
  db?: FcmDbAdapter;
  messaging?: MessagingLike;
  isConfigured?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
}

const PERMANENT_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

const TRANSIENT_ERROR_CODES = new Set([
  'messaging/internal-error',
  'messaging/server-unavailable',
  'messaging/quota-exceeded',
  'messaging/unknown-error',
  'app/network-error',
]);

export function isValidFcmTokenFormat(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (trimmed.length < 20 || trimmed.length > 4096) return false;
  return !/\s/.test(trimmed);
}

export function normalizePlatform(platform: unknown): DevicePlatform | null {
  if (platform === undefined || platform === null || platform === '') return 'web';
  if (typeof platform !== 'string') return null;
  const normalized = platform.trim().toLowerCase();
  return (VALID_PLATFORMS as readonly string[]).includes(normalized)
    ? (normalized as DevicePlatform)
    : null;
}

export function isPermanentFcmError(code: string | undefined): boolean {
  return typeof code === 'string' && PERMANENT_ERROR_CODES.has(code);
}

export function isTransientFcmError(code: string | undefined): boolean {
  return typeof code === 'string' && TRANSIENT_ERROR_CODES.has(code);
}

export function maskDeviceToken(token: string): string {
  if (token.length <= 10) return '***';
  return `${token.slice(0, 4)}...${token.slice(-6)}`;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function resolveDb(deps?: FcmDeps): FcmDbAdapter {
  return deps?.db ?? { query, queryOne };
}

/**
 * Register or refresh a device FCM token for the authenticated user & church.
 * Any active ownership of the same physical token by another user is
 * invalidated so a shared browser/device never leaks pushes across accounts.
 */
export async function registerDeviceToken(
  input: {
    userId: string;
    churchId: string;
    token: string;
    deviceId?: string | null;
    platform?: DevicePlatform;
  },
  deps?: FcmDeps,
): Promise<DeviceTokenRecord> {
  if (!isValidFcmTokenFormat(input.token)) {
    throw new Error('INVALID_FCM_TOKEN');
  }
  const platform = normalizePlatform(input.platform);
  if (!platform) {
    throw new Error('INVALID_DEVICE_PLATFORM');
  }

  const db = resolveDb(deps);
  const token = input.token.trim();
  const deviceId =
    typeof input.deviceId === 'string' && input.deviceId.trim()
      ? input.deviceId.trim().slice(0, 128)
      : null;

  // Prevent cross-user push leakage if another account previously used this device token
  await db.query(
    `UPDATE "device_tokens"
     SET "invalidatedAt" = now(), "updatedAt" = now()
     WHERE "token" = $1 AND "userId" <> $2 AND "invalidatedAt" IS NULL`,
    [token, input.userId],
  );

  const row = await db.queryOne<DeviceTokenRecord>(
    `INSERT INTO "device_tokens"
       ("id", "userId", "churchId", "token", "deviceId", "platform", "createdAt", "updatedAt", "invalidatedAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, now(), now(), NULL)
     ON CONFLICT ("userId", "token") DO UPDATE SET
       "churchId" = EXCLUDED."churchId",
       "deviceId" = COALESCE(EXCLUDED."deviceId", "device_tokens"."deviceId"),
       "platform" = EXCLUDED."platform",
       "invalidatedAt" = NULL,
       "updatedAt" = now()
     RETURNING "id", "userId", "churchId", "deviceId", "platform", "createdAt", "updatedAt"`,
    [input.userId, input.churchId, token, deviceId, platform],
  );

  if (!row) {
    throw new Error('DEVICE_TOKEN_UPSERT_FAILED');
  }

  return row;
}

/**
 * Unregister (invalidate) a token strictly scoped to the owning user & church.
 */
export async function unregisterDeviceToken(
  input: { userId: string; churchId: string; token: string },
  deps?: FcmDeps,
): Promise<boolean> {
  if (!isValidFcmTokenFormat(input.token)) {
    throw new Error('INVALID_FCM_TOKEN');
  }
  const db = resolveDb(deps);
  const rows = await db.query<{ id: string }>(
    `UPDATE "device_tokens"
     SET "invalidatedAt" = now(), "updatedAt" = now()
     WHERE "userId" = $1 AND "churchId" = $2 AND "token" = $3 AND "invalidatedAt" IS NULL
     RETURNING "id"`,
    [input.userId, input.churchId, input.token.trim()],
  );
  return rows.length > 0;
}

export async function listUserDevices(
  input: { userId: string; churchId: string },
  deps?: FcmDeps,
): Promise<
  Array<{
    id: string;
    deviceId: string | null;
    platform: DevicePlatform;
    tokenPreview: string;
    createdAt: Date;
    updatedAt: Date;
  }>
> {
  const db = resolveDb(deps);
  const rows = await db.query<{
    id: string;
    deviceId: string | null;
    platform: DevicePlatform;
    token: string;
    createdAt: Date;
    updatedAt: Date;
  }>(
    `SELECT "id", "deviceId", "platform", "token", "createdAt", "updatedAt"
     FROM "device_tokens"
     WHERE "userId" = $1 AND "churchId" = $2 AND "invalidatedAt" IS NULL
     ORDER BY "updatedAt" DESC`,
    [input.userId, input.churchId],
  );

  return rows.map((row) => ({
    id: row.id,
    deviceId: row.deviceId,
    platform: row.platform,
    tokenPreview: maskDeviceToken(row.token),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

async function claimDedupeKey(
  db: FcmDbAdapter,
  dedupeKey: string | undefined,
  churchId: string,
): Promise<boolean> {
  if (!dedupeKey) return true;
  const rows = await db.query<{ dedupeKey: string }>(
    `INSERT INTO "fcm_idempotency" ("dedupeKey", "churchId")
     VALUES ($1, $2)
     ON CONFLICT ("dedupeKey") DO NOTHING
     RETURNING "dedupeKey"`,
    [dedupeKey.slice(0, 200), churchId],
  );
  return rows.length > 0;
}

async function invalidateTokens(
  db: FcmDbAdapter,
  tokens: string[],
  churchId: string,
): Promise<number> {
  if (tokens.length === 0) return 0;
  const rows = await db.query<{ id: string }>(
    `UPDATE "device_tokens"
     SET "invalidatedAt" = now(), "updatedAt" = now()
     WHERE "churchId" = $1 AND "token" = ANY($2::text[]) AND "invalidatedAt" IS NULL
     RETURNING "id"`,
    [churchId, tokens],
  );
  return rows.length;
}

function sanitizeData(
  data?: Record<string, string>,
  link?: string,
): Record<string, string> | undefined {
  const entries: Array<[string, string]> = [];
  if (data) {
    for (const [key, value] of Object.entries(data)) {
      if (key === 'link') {
        if (typeof value === 'string' && isSafeInternalLink(value)) {
          entries.push([key, value.slice(0, 500)]);
        }
      } else if (typeof value === 'string') {
        entries.push([key, value.slice(0, 500)]);
      }
    }
  }
  if (link && isSafeInternalLink(link)) {
    entries.push(['link', link.slice(0, 500)]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function isSafeInternalLink(link: string): boolean {
  return (
    link.startsWith('/') &&
    !link.startsWith('//') &&
    !link.includes('\\') &&
    !/[\u0000-\u001f]/.test(link)
  );
}

async function sendBatchWithRetry(
  messaging: MessagingLike,
  tokens: string[],
  payload: FcmPayload,
  maxAttempts: number,
  baseDelayMs: number,
  sleep: (ms: number) => Promise<void>,
): Promise<{
  sent: number;
  failed: number;
  invalidTokens: string[];
}> {
  let pendingTokens = [...tokens];
  let sent = 0;
  const invalidTokens: string[] = [];
  const data = sanitizeData(payload.data, payload.link);

  for (let attempt = 1; attempt <= maxAttempts && pendingTokens.length > 0; attempt++) {
    const response = await messaging.sendEachForMulticast({
      tokens: pendingTokens,
      notification: {
        title: payload.title.slice(0, 120),
        body: payload.body.slice(0, 500),
      },
      data,
    });

    const retryTokens: string[] = [];
    response.responses.forEach((res, idx) => {
      const token = pendingTokens[idx];
      if (res.success) {
        sent += 1;
        return;
      }
      const code = res.error?.code;
      if (isPermanentFcmError(code)) {
        invalidTokens.push(token);
      } else if (isTransientFcmError(code) && attempt < maxAttempts) {
        retryTokens.push(token);
      }
    });

    pendingTokens = retryTokens;
    if (pendingTokens.length > 0 && attempt < maxAttempts) {
      const delay = baseDelayMs * 2 ** (attempt - 1);
      await sleep(delay);
    }
  }

  const failed = tokens.length - sent;
  return { sent, failed, invalidTokens };
}

async function recordDeliveryLog(
  db: FcmDbAdapter,
  entry: {
    churchId: string;
    scope: FcmSendScope;
    eventType?: string;
    targetCount: number;
    result: FcmSendResult;
    dedupeKey?: string;
  },
): Promise<void> {
  const status = entry.result.skipped
    ? 'skipped'
    : entry.result.failed === 0
      ? 'sent'
      : entry.result.sent > 0
        ? 'partial'
        : 'failed';

  const errorSummary = entry.result.reason
    ? entry.result.reason.slice(0, 240)
    : entry.result.failed > 0
      ? `${entry.result.failed} delivery failure(s)`
      : null;

  try {
    await db.query(
      `INSERT INTO "fcm_delivery_logs"
         ("id", "churchId", "scope", "eventType", "status", "targetCount", "sentCount", "failedCount", "invalidatedCount", "dedupeKey", "errorSummary", "createdAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
      [
        entry.churchId,
        entry.scope,
        (entry.eventType || 'general').slice(0, 64),
        status,
        entry.targetCount,
        entry.result.sent,
        entry.result.failed,
        entry.result.invalidated,
        entry.dedupeKey ? entry.dedupeKey.slice(0, 200) : null,
        errorSummary,
      ],
    );
  } catch (error) {
    console.warn(
      '[fcm] Delivery log was not recorded:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  }
}

async function dispatchToTokens(
  tokens: string[],
  churchId: string,
  scope: FcmSendScope,
  payload: FcmPayload,
  options?: FcmSendOptions,
  deps?: FcmDeps,
): Promise<FcmSendResult> {
  const db = resolveDb(deps);
  const isConfigured = deps?.isConfigured ?? isFirebaseAdminConfigured;

  if (!isConfigured()) {
    const skipped: FcmSendResult = {
      sent: 0,
      failed: 0,
      invalidated: 0,
      skipped: true,
      reason: 'firebase_admin_not_configured',
    };
    await recordDeliveryLog(db, {
      churchId,
      scope,
      eventType: options?.eventType,
      targetCount: tokens.length,
      result: skipped,
      dedupeKey: options?.dedupeKey,
    });
    return skipped;
  }

  if (tokens.length === 0) {
    const skipped: FcmSendResult = {
      sent: 0,
      failed: 0,
      invalidated: 0,
      skipped: true,
      reason: 'no_active_tokens',
    };
    await recordDeliveryLog(db, {
      churchId,
      scope,
      eventType: options?.eventType,
      targetCount: 0,
      result: skipped,
      dedupeKey: options?.dedupeKey,
    });
    return skipped;
  }

  const claimed = await claimDedupeKey(db, options?.dedupeKey, churchId);
  if (!claimed) {
    const skipped: FcmSendResult = {
      sent: 0,
      failed: 0,
      invalidated: 0,
      skipped: true,
      reason: 'duplicate_dedupe_key',
    };
    await recordDeliveryLog(db, {
      churchId,
      scope,
      eventType: options?.eventType,
      targetCount: tokens.length,
      result: skipped,
      dedupeKey: options?.dedupeKey,
    });
    return skipped;
  }

  const messaging = deps?.messaging ?? getFirebaseAdminMessaging();
  const sleep = deps?.sleep ?? defaultSleep;
  const maxAttempts = Math.max(1, Math.min(5, options?.maxAttempts ?? 3));
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? 200);

  let totalSent = 0;
  let totalFailed = 0;
  const allInvalidTokens: string[] = [];

  for (let i = 0; i < tokens.length; i += 500) {
    const chunk = tokens.slice(i, i + 500);
    const batch = await sendBatchWithRetry(
      messaging,
      chunk,
      payload,
      maxAttempts,
      baseDelayMs,
      sleep,
    );
    totalSent += batch.sent;
    totalFailed += batch.failed;
    allInvalidTokens.push(...batch.invalidTokens);
  }

  const invalidated = await invalidateTokens(db, allInvalidTokens, churchId);

  if (options?.dedupeKey) {
    await db.query(
      `UPDATE "fcm_idempotency"
       SET "sentCount" = $2, "failedCount" = $3
       WHERE "dedupeKey" = $1`,
      [options.dedupeKey.slice(0, 200), totalSent, totalFailed],
    );
  }

  const result: FcmSendResult = {
    sent: totalSent,
    failed: totalFailed,
    invalidated,
    skipped: false,
  };

  await recordDeliveryLog(db, {
    churchId,
    scope,
    eventType: options?.eventType,
    targetCount: tokens.length,
    result,
    dedupeKey: options?.dedupeKey,
  });

  return result;
}

export function canSendChurchPush(access: AccessContext): boolean {
  return (
    access.privileged ||
    access.permissions?.includes('news.write') === true ||
    access.permissions?.includes('notifications.send') === true
  );
}

export function canSendGroupPush(access: AccessContext): boolean {
  return (
    canSendChurchPush(access) ||
    access.permissions?.includes('followups.write') === true
  );
}

export async function sendToUser(
  userId: string,
  churchId: string,
  payload: FcmPayload,
  options?: FcmSendOptions,
  deps?: FcmDeps,
): Promise<FcmSendResult> {
  const db = resolveDb(deps);
  const rows = await db.query<{ token: string }>(
    `SELECT "token"
     FROM "device_tokens"
     WHERE "userId" = $1 AND "churchId" = $2 AND "invalidatedAt" IS NULL`,
    [userId, churchId],
  );
  const tokens = rows.map((r) => r.token);
  return dispatchToTokens(tokens, churchId, 'user', payload, options, deps);
}

export async function sendToUsersInternal(
  userIds: string[],
  churchId: string,
  payload: FcmPayload,
  options?: FcmSendOptions,
  deps?: FcmDeps,
): Promise<FcmSendResult> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return dispatchToTokens([], churchId, 'group', payload, options, deps);
  }
  const db = resolveDb(deps);
  const rows = await db.query<{ token: string }>(
    `SELECT DISTINCT "token"
     FROM "device_tokens"
     WHERE "userId" = ANY($1::uuid[]) AND "churchId" = $2 AND "invalidatedAt" IS NULL`,
    [uniqueIds, churchId],
  );
  const tokens = rows.map((r) => r.token);
  return dispatchToTokens(tokens, churchId, 'group', payload, options, deps);
}

export async function sendToUsers(
  userIds: string[],
  churchId: string,
  payload: FcmPayload,
  senderAccess: AccessContext,
  options?: FcmSendOptions,
  deps?: FcmDeps,
): Promise<FcmSendResult> {
  if (!canSendGroupPush(senderAccess)) {
    throw new Error('FORBIDDEN_GROUP_PUSH');
  }
  return sendToUsersInternal(userIds, churchId, payload, options, deps);
}

export async function sendToClass(
  classId: string,
  churchId: string,
  payload: FcmPayload,
  senderAccess: AccessContext,
  options?: FcmSendOptions,
  deps?: FcmDeps,
): Promise<FcmSendResult> {
  if (!canWriteClass(senderAccess, classId) && !canManageServantsInClass(senderAccess, classId)) {
    throw new Error('FORBIDDEN_CLASS_PUSH');
  }
  const db = resolveDb(deps);
  const rows = await db.query<{ token: string }>(
    `SELECT DISTINCT dt."token"
     FROM "device_tokens" dt
     JOIN "users" u ON u."id" = dt."userId"
     LEFT JOIN "servants" s ON s."userId" = u."id"
     LEFT JOIN "servants_classes" sc ON sc."servantsId" = s."id"
     WHERE dt."churchId" = $1
       AND dt."invalidatedAt" IS NULL
       AND (sc."classesId" = $2 OR u."role" IN ('admin', 'priest'))`,
    [churchId, classId],
  );
  const tokens = rows.map((r) => r.token);
  return dispatchToTokens(tokens, churchId, 'class', payload, options, deps);
}

export async function sendToChurch(
  churchId: string,
  payload: FcmPayload,
  senderAccess: AccessContext,
  options?: FcmSendOptions,
  deps?: FcmDeps,
): Promise<FcmSendResult> {
  if (!canSendChurchPush(senderAccess)) {
    throw new Error('FORBIDDEN_CHURCH_PUSH');
  }

  const db = resolveDb(deps);
  const rows = await db.query<{ token: string }>(
    `SELECT DISTINCT "token"
     FROM "device_tokens"
     WHERE "churchId" = $1 AND "invalidatedAt" IS NULL`,
    [churchId],
  );
  const tokens = rows.map((r) => r.token);
  return dispatchToTokens(tokens, churchId, 'church', payload, options, deps);
}
