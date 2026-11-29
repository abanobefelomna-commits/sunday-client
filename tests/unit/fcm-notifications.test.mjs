import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  isValidFcmTokenFormat,
  normalizePlatform,
  maskDeviceToken,
  isPermanentFcmError,
  isTransientFcmError,
  registerDeviceToken,
  unregisterDeviceToken,
  listUserDevices,
  sendToUser,
  sendToUsers,
  sendToClass,
  sendToChurch,
} from '../../src/server/notifications/fcm.ts';

function createMockFcmDb() {
  const tokens = [];
  const idempotency = new Map();
  const deliveryLogs = [];
  let idSeq = 1;

  const db = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.startsWith('UPDATE "device_tokens" SET "invalidatedAt" = now(), "updatedAt" = now() WHERE "token" = $1 AND "userId" <> $2')) {
        const [token, userId] = params;
        for (const row of tokens) {
          if (row.token === token && row.userId !== userId && row.invalidatedAt === null) {
            row.invalidatedAt = new Date();
            row.updatedAt = new Date();
          }
        }
        return [];
      }

      if (normalized.startsWith('INSERT INTO "device_tokens"')) {
        const [userId, churchId, token, deviceId, platform] = params;
        let existing = tokens.find((r) => r.userId === userId && r.token === token);
        const now = new Date();
        if (existing) {
          existing.churchId = churchId;
          existing.deviceId = deviceId ?? existing.deviceId;
          existing.platform = platform;
          existing.invalidatedAt = null;
          existing.updatedAt = now;
        } else {
          existing = {
            id: `tok-${idSeq++}`,
            userId,
            churchId,
            token,
            deviceId: deviceId ?? null,
            platform,
            createdAt: now,
            updatedAt: now,
            invalidatedAt: null,
          };
          tokens.push(existing);
        }
        return [
          {
            id: existing.id,
            userId: existing.userId,
            churchId: existing.churchId,
            deviceId: existing.deviceId,
            platform: existing.platform,
            createdAt: existing.createdAt,
            updatedAt: existing.updatedAt,
          },
        ];
      }

      if (normalized.startsWith('UPDATE "device_tokens" SET "invalidatedAt" = now(), "updatedAt" = now() WHERE "userId" = $1 AND "churchId" = $2 AND "token" = $3')) {
        const [userId, churchId, token] = params;
        const matched = [];
        for (const row of tokens) {
          if (
            row.userId === userId &&
            row.churchId === churchId &&
            row.token === token &&
            row.invalidatedAt === null
          ) {
            row.invalidatedAt = new Date();
            row.updatedAt = new Date();
            matched.push({ id: row.id });
          }
        }
        return matched;
      }

      if (normalized.startsWith('SELECT "id", "deviceId", "platform", "token"')) {
        const [userId, churchId] = params;
        return tokens
          .filter((r) => r.userId === userId && r.churchId === churchId && r.invalidatedAt === null)
          .map((r) => ({ ...r }));
      }

      if (normalized.startsWith('INSERT INTO "fcm_idempotency"')) {
        const [dedupeKey, churchId] = params;
        if (idempotency.has(dedupeKey)) return [];
        idempotency.set(dedupeKey, { dedupeKey, churchId, sentCount: 0, failedCount: 0 });
        return [{ dedupeKey }];
      }

      if (normalized.startsWith('UPDATE "fcm_idempotency"')) {
        const [dedupeKey, sentCount, failedCount] = params;
        const rec = idempotency.get(dedupeKey);
        if (rec) {
          rec.sentCount = sentCount;
          rec.failedCount = failedCount;
        }
        return [];
      }

      if (normalized.startsWith('UPDATE "device_tokens" SET "invalidatedAt" = now(), "updatedAt" = now() WHERE "churchId" = $1 AND "token" = ANY($2::text[])')) {
        const [churchId, invalidList] = params;
        const matched = [];
        for (const row of tokens) {
          if (row.churchId === churchId && invalidList.includes(row.token) && row.invalidatedAt === null) {
            row.invalidatedAt = new Date();
            matched.push({ id: row.id });
          }
        }
        return matched;
      }

      if (normalized.startsWith('SELECT "token" FROM "device_tokens" WHERE "userId" = $1 AND "churchId" = $2')) {
        const [userId, churchId] = params;
        return tokens
          .filter((r) => r.userId === userId && r.churchId === churchId && r.invalidatedAt === null)
          .map((r) => ({ token: r.token }));
      }

      if (normalized.startsWith('SELECT DISTINCT "token" FROM "device_tokens" WHERE "userId" = ANY($1::uuid[]) AND "churchId" = $2')) {
        const [userIds, churchId] = params;
        const set = new Set(
          tokens
            .filter((r) => userIds.includes(r.userId) && r.churchId === churchId && r.invalidatedAt === null)
            .map((r) => r.token),
        );
        return [...set].map((token) => ({ token }));
      }

      if (normalized.startsWith('SELECT DISTINCT dt."token" FROM "device_tokens" dt')) {
        const [churchId] = params;
        const set = new Set(
          tokens
            .filter((r) => r.churchId === churchId && r.invalidatedAt === null)
            .map((r) => r.token),
        );
        return [...set].map((token) => ({ token }));
      }

      if (normalized.startsWith('SELECT DISTINCT "token" FROM "device_tokens" WHERE "churchId" = $1')) {
        const [churchId] = params;
        const set = new Set(
          tokens
            .filter((r) => r.churchId === churchId && r.invalidatedAt === null)
            .map((r) => r.token),
        );
        return [...set].map((token) => ({ token }));
      }

      if (normalized.startsWith('INSERT INTO "fcm_delivery_logs"')) {
        const [
          churchId,
          scope,
          eventType,
          status,
          targetCount,
          sentCount,
          failedCount,
          invalidatedCount,
          dedupeKey,
          errorSummary,
        ] = params;
        deliveryLogs.push({
          churchId,
          scope,
          eventType,
          status,
          targetCount,
          sentCount,
          failedCount,
          invalidatedCount,
          dedupeKey,
          errorSummary,
        });
        return [];
      }

      throw new Error(`Unhandled SQL in mock DB: ${normalized}`);
    },
    async queryOne(sql, params = []) {
      const rows = await db.query(sql, params);
      return rows[0] ?? null;
    },
  };

  return { db, tokens, idempotency, deliveryLogs };
}

const VALID_TOKEN_A = 'fcm_valid_token_aaaaaaaaaaaaaaaaaaaaaaaa_001';
const VALID_TOKEN_B = 'fcm_valid_token_bbbbbbbbbbbbbbbbbbbbbbbb_002';
const CHURCH_1 = '11111111-1111-4111-8111-111111111111';
const CHURCH_2 = '22222222-2222-4222-8222-222222222222';
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CLASS_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const servantAccess = {
  privileged: false,
  classIds: [CLASS_1],
  userId: USER_1,
  role: 'servant',
  servantId: 's1',
  servantRole: 'خادم',
  permissions: [],
};

const adminAccess = {
  privileged: true,
  classIds: [],
  userId: USER_2,
  role: 'admin',
  servantId: null,
  servantRole: 'مسؤول',
  permissions: [],
};

test('FCM token validation and platform normalization reject invalid inputs', () => {
  assert.equal(isValidFcmTokenFormat(VALID_TOKEN_A), true);
  assert.equal(isValidFcmTokenFormat('short'), false);
  assert.equal(isValidFcmTokenFormat('has spaces in token string 12345'), false);
  assert.equal(isValidFcmTokenFormat(null), false);
  assert.equal(normalizePlatform(undefined), 'web');
  assert.equal(normalizePlatform('ANDROID'), 'android');
  assert.equal(normalizePlatform('windows-phone'), null);
  assert.equal(maskDeviceToken(VALID_TOKEN_A), 'fcm_...aa_001');
  assert.equal(isPermanentFcmError('messaging/registration-token-not-registered'), true);
  assert.equal(isTransientFcmError('messaging/server-unavailable'), true);
});

test('registerDeviceToken registers, updates, masks, and prevents cross-user leakage', async () => {
  const { db, tokens } = createMockFcmDb();

  const rec1 = await registerDeviceToken(
    { userId: USER_1, churchId: CHURCH_1, token: VALID_TOKEN_A, deviceId: 'browser-1', platform: 'web' },
    { db },
  );
  assert.equal(rec1.userId, USER_1);
  assert.equal(rec1.platform, 'web');

  // Re-registering same physical token under USER_2 must invalidate USER_1's ownership
  await registerDeviceToken(
    { userId: USER_2, churchId: CHURCH_1, token: VALID_TOKEN_A, deviceId: 'browser-1', platform: 'android' },
    { db },
  );
  const user1Row = tokens.find((t) => t.userId === USER_1);
  assert.ok(user1Row.invalidatedAt !== null);

  const user2Devices = await listUserDevices({ userId: USER_2, churchId: CHURCH_1 }, { db });
  assert.equal(user2Devices.length, 1);
  assert.equal(user2Devices[0].tokenPreview, maskDeviceToken(VALID_TOKEN_A));

  // User 1 cannot unregister User 2's token or a token in another church
  const removedByWrongUser = await unregisterDeviceToken(
    { userId: USER_1, churchId: CHURCH_1, token: VALID_TOKEN_A },
    { db },
  );
  assert.equal(removedByWrongUser, false);

  const removedByWrongChurch = await unregisterDeviceToken(
    { userId: USER_2, churchId: CHURCH_2, token: VALID_TOKEN_A },
    { db },
  );
  assert.equal(removedByWrongChurch, false);

  const removedByOwner = await unregisterDeviceToken(
    { userId: USER_2, churchId: CHURCH_1, token: VALID_TOKEN_A },
    { db },
  );
  assert.equal(removedByOwner, true);
});

test('FCM enforces server-side authorization and church isolation', async () => {
  const { db } = createMockFcmDb();
  await registerDeviceToken({ userId: USER_1, churchId: CHURCH_1, token: VALID_TOKEN_A }, { db });

  const mockMessaging = {
    async sendEachForMulticast() {
      return { successCount: 1, failureCount: 0, responses: [{ success: true }] };
    },
  };

  await assert.rejects(
    () =>
      sendToChurch(
        CHURCH_1,
        { title: 'Test', body: 'Body' },
        servantAccess,
        {},
        { db, messaging: mockMessaging, isConfigured: () => true },
      ),
    /FORBIDDEN_CHURCH_PUSH/,
  );

  await assert.rejects(
    () =>
      sendToUsers(
        [USER_1],
        CHURCH_1,
        { title: 'Test', body: 'Body' },
        servantAccess,
        {},
        { db, messaging: mockMessaging, isConfigured: () => true },
      ),
    /FORBIDDEN_GROUP_PUSH/,
  );

  await assert.rejects(
    () =>
      sendToClass(
        'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        CHURCH_1,
        { title: 'Test', body: 'Body' },
        servantAccess,
        {},
        { db, messaging: mockMessaging, isConfigured: () => true },
      ),
    /FORBIDDEN_CLASS_PUSH/,
  );

  // Sending to CHURCH_2 never delivers to CHURCH_1's token
  const crossChurchRes = await sendToChurch(
    CHURCH_2,
    { title: 'Cross', body: 'Should skip' },
    adminAccess,
    {},
    { db, messaging: mockMessaging, isConfigured: () => true },
  );
  assert.equal(crossChurchRes.skipped, true);
  assert.equal(crossChurchRes.reason, 'no_active_tokens');
});

test('FCM retries transient errors, invalidates permanent errors, deduplicates, and logs safely', async () => {
  const { db, tokens, deliveryLogs } = createMockFcmDb();
  await registerDeviceToken({ userId: USER_1, churchId: CHURCH_1, token: VALID_TOKEN_A }, { db });
  await registerDeviceToken({ userId: USER_2, churchId: CHURCH_1, token: VALID_TOKEN_B }, { db });

  let calls = 0;
  const messaging = {
    async sendEachForMulticast({ tokens: batch }) {
      calls += 1;
      if (calls === 1) {
        assert.equal(batch.length, 2);
        return {
          successCount: 0,
          failureCount: 2,
          responses: [
            { success: false, error: { code: 'messaging/server-unavailable' } },
            { success: false, error: { code: 'messaging/registration-token-not-registered' } },
          ],
        };
      }
      // Retry only includes the transient token, never the permanently invalid one
      assert.deepEqual(batch, [VALID_TOKEN_A]);
      return {
        successCount: 1,
        failureCount: 0,
        responses: [{ success: true }],
      };
    },
  };

  const result = await sendToChurch(
    CHURCH_1,
    { title: 'خبر جديد', body: 'تفاصيل الخبر', link: '/news/1' },
    adminAccess,
    { dedupeKey: 'news:1', eventType: 'news_published', maxAttempts: 3, baseDelayMs: 0 },
    { db, messaging, isConfigured: () => true, sleep: async () => {} },
  );

  assert.equal(calls, 2);
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.invalidated, 1);
  assert.equal(result.skipped, false);

  // Permanently invalid token is marked invalidatedAt
  assert.ok(tokens.find((t) => t.token === VALID_TOKEN_B).invalidatedAt !== null);
  assert.equal(tokens.find((t) => t.token === VALID_TOKEN_A).invalidatedAt, null);

  // Re-running with the same dedupeKey must skip without calling FCM
  const duplicate = await sendToChurch(
    CHURCH_1,
    { title: 'خبر جديد', body: 'تفاصيل الخبر', link: '/news/1' },
    adminAccess,
    { dedupeKey: 'news:1', eventType: 'news_published' },
    { db, messaging, isConfigured: () => true, sleep: async () => {} },
  );
  assert.equal(duplicate.skipped, true);
  assert.equal(duplicate.reason, 'duplicate_dedupe_key');
  assert.equal(calls, 2);

  // Delivery logs exist and never contain raw tokens
  assert.equal(deliveryLogs.length, 2);
  assert.equal(deliveryLogs[0].scope, 'church');
  assert.equal(deliveryLogs[0].status, 'partial');
  assert.equal(JSON.stringify(deliveryLogs).includes(VALID_TOKEN_A), false);
  assert.equal(JSON.stringify(deliveryLogs).includes(VALID_TOKEN_B), false);
});

test('FCM routes enforce tenant, auth, same-origin, and permissions', () => {
  const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');
  const tokensRoute = read('app/api/notifications/tokens/route.ts');
  const sendRoute = read('app/api/notifications/send/route.ts');
  const newsRoute = read('app/api/news/route.ts');

  assert.match(tokensRoute, /withTenant/);
  assert.match(tokensRoute, /getAuthUser/);
  assert.match(tokensRoute, /requireSameOrigin/);
  assert.match(tokensRoute, /isValidFcmTokenFormat/);

  assert.match(sendRoute, /withTenant/);
  assert.match(sendRoute, /getAuthUser/);
  assert.match(sendRoute, /getAccessContext/);
  assert.match(sendRoute, /requireSameOrigin/);
  assert.match(sendRoute, /canSendChurchPush|canSendGroupPush/);

  assert.match(newsRoute, /sendToChurch/);
  assert.match(newsRoute, /dedupeKey/);
});
