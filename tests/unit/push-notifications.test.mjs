import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const core = await import('../../src/server/push/core.ts');
const service = await import('../../src/server/push/service.ts');
const appCheck = await import('../../src/server/push/app-check.ts');
const admin = await import('../../src/server/firebase/admin.ts');

const CHURCH_A = '11111111-1111-4111-8111-111111111111';
const CHURCH_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function tokenFor(index) {
  return `fcm-token-${String(index).padStart(8, '0')}-${'x'.repeat(40)}`;
}

function fakeStore(options = {}) {
  const settings = options.settings ?? { ...core.DEFAULT_REMINDER_SETTINGS };
  const calls = { claim: [], finish: [], invalidate: [], active: [], audience: [], removed: [] };
  let claims = options.claims ?? 1;
  return {
    calls,
    store: {
      async registerToken() {},
      async removeToken(userId, token) {
        calls.removed.push({ userId, token });
        return options.removeResult ?? true;
      },
      async claimDelivery(input) {
        calls.claim.push(input);
        if (options.claimAlways === false) return null;
        if (claims <= 0) return null;
        claims -= 1;
        return `claim-${calls.claim.length}`;
      },
      async finishDelivery(id, patch) {
        calls.finish.push({ id, patch });
      },
      async activeTokens(churchId, userIds, preference) {
        calls.active.push({ churchId, userIds, preference });
        return options.tokens ?? [tokenFor(1)];
      },
      async invalidateTokens(churchId, tokens, reason) {
        calls.invalidate.push({ churchId, tokens, reason });
        return tokens.length;
      },
      async audience(churchId, preference) {
        calls.audience.push({ churchId, preference });
        return options.audienceIds ?? [USER_A];
      },
      async getSettings() { return settings; },
      async saveSettings() {},
    },
  };
}

function fakeMessaging(handler) {
  const calls = [];
  return {
    calls,
    messaging: {
      async sendEachForMulticast(message) {
        calls.push(message);
        if (handler) return handler(message);
        return {
          successCount: message.tokens.length,
          failureCount: 0,
          responses: message.tokens.map(() => ({ success: true })),
        };
      },
    },
  };
}

function fakeLog() {
  const entries = [];
  return {
    entries,
    log: {
      info(message, meta) {
        entries.push({ level: 'info', message, meta });
      },
      warn(message, meta) {
        entries.push({ level: 'warn', message, meta });
      },
    },
  };
}

test('push payloads use fixed generic copy and never user text', () => {
  for (const kind of ['news', 'weekly', 'test']) {
    const payload = core.buildPushPayload(kind);
    assert.equal(payload.notification.title, core.PUSH_COPY[kind].title);
    assert.equal(payload.notification.body, core.PUSH_COPY[kind].body);
    assert.equal(payload.data.kind, kind);
    assert.ok(core.isSafeInternalLink(payload.data.url));
    assert.doesNotMatch(payload.notification.body, /\{.*\}/);
  }
  const injected = core.buildPushPayload('news', '/news/../admin');
  assert.equal(injected.notification.title, core.PUSH_COPY.news.title);
});

test('external, protocol-relative and control-character links are rejected', () => {
  for (const link of [
    'https://evil.example',
    '//evil.example/news',
    '/\\evil',
    '/news path',
    '/news\n',
    'javascript:alert(1)',
    '',
    '/'.repeat(201),
  ]) {
    assert.equal(core.isSafeInternalLink(link), false, `must reject ${JSON.stringify(link)}`);
  }
  assert.equal(core.isSafeInternalLink('/news'), true);
  assert.equal(core.buildPushPayload('news', 'https://evil.example').data.url, '/news');
});

test('sanitizePushText removes control characters and markup', () => {
  assert.equal(core.sanitizePushText('a\u0000b\n<c>'), 'a b c');
  assert.equal(core.sanitizePushText(42), '');
  assert.ok(core.sanitizePushText('x'.repeat(500)).length <= 180);
});

test('device tokens are validated and masked', () => {
  assert.equal(core.isValidFcmTokenFormat('short'), false);
  assert.equal(core.isValidFcmTokenFormat(tokenFor(1)), true);
  assert.equal(core.isValidFcmTokenFormat(`${tokenFor(1)} with-space`), false);
  assert.equal(core.isValidFcmTokenFormat(null), false);
  assert.equal(core.maskDeviceToken(tokenFor(1)).includes(tokenFor(1)), false);
});

test('platforms are restricted to web/android/ios', () => {
  assert.equal(core.normalizePlatform(undefined), 'web');
  assert.equal(core.normalizePlatform('WEB'), 'web');
  assert.equal(core.normalizePlatform('ios'), 'ios');
  assert.equal(core.normalizePlatform('desktop'), null);
});

test('only permanent FCM errors invalidate a token', () => {
  assert.equal(core.isPermanentFcmError('messaging/registration-token-not-registered'), true);
  assert.equal(core.isPermanentFcmError('messaging/invalid-registration-token'), true);
  assert.equal(core.isPermanentFcmError('messaging/mismatched-credential'), true);
  assert.equal(core.isPermanentFcmError('messaging/server-unavailable'), false);
  assert.equal(core.isPermanentFcmError(undefined), false);
});

test('weekly reminder matches the church local Friday 18:00 in Cairo', () => {
  // 2026-11-27 is a Friday; Cairo is UTC+2 in November, so 16:00Z = 18:00 local.
  const fridayEvening = new Date('2026-11-27T16:00:00Z');
  const slot = core.reminderSlot(fridayEvening, { ...core.DEFAULT_REMINDER_SETTINGS });
  assert.equal(slot.slotKey, '2026-11-27');
  assert.equal(slot.localDayOfWeek, 5);
  assert.equal(slot.localHour, 18);
  assert.equal(slot.due, true);

  assert.equal(
    core.reminderSlot(new Date('2026-11-27T15:00:00Z'), { ...core.DEFAULT_REMINDER_SETTINGS }).due,
    false,
  );
  assert.equal(
    core.reminderSlot(new Date('2026-11-26T16:00:00Z'), { ...core.DEFAULT_REMINDER_SETTINGS }).due,
    false,
  );
  assert.equal(
    core.reminderSlot(fridayEvening, { ...core.DEFAULT_REMINDER_SETTINGS, enabled: false }).due,
    false,
  );
});

test('invalid timezone falls back to Cairo and is reported', () => {
  const slot = core.reminderSlot(new Date('2026-11-27T16:00:00Z'), {
    ...core.DEFAULT_REMINDER_SETTINGS,
    timezone: 'Mars/Olympus',
  });
  assert.equal(slot.timezone, 'Africa/Cairo');
  assert.equal(slot.timezoneFallback, true);
  assert.equal(slot.due, true);
  assert.equal(core.isSupportedTimezone('Africa/Cairo'), true);
  assert.equal(core.isSupportedTimezone('Mars/Olympus'), false);
});

test('dedupe keys are unique per church and per event', () => {
  assert.notEqual(core.weeklyDedupeKey(CHURCH_A, '2026-11-27'), core.weeklyDedupeKey(CHURCH_B, '2026-11-27'));
  assert.notEqual(core.newsDedupeKey(CHURCH_A, 'p1'), core.newsDedupeKey(CHURCH_A, 'p2'));
  assert.equal(core.weeklyDedupeKey(CHURCH_A, '2026-11-27'), `weekly:${CHURCH_A}:2026-11-27`);
});

test('only privileged roles or news.write may push to the church', () => {
  assert.equal(core.canSendChurchPush({ privileged: true, permissions: [] }), true);
  assert.equal(core.canSendChurchPush({ privileged: false, permissions: ['news.write'] }), true);
  assert.equal(core.canSendChurchPush({ privileged: false, permissions: ['news.read'] }), false);
  assert.equal(core.canSendChurchPush({ privileged: false, permissions: null }), false);
});

test('a duplicate claim is skipped without sending', async () => {
  const fake = fakeStore({ claimAlways: false });
  const msg = fakeMessaging();
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-1' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'duplicate');
  assert.equal(msg.calls.length, 0);
  assert.equal(fake.calls.active.length, 0);
  assert.equal(fake.calls.claim[0].dedupeKey, core.newsDedupeKey(CHURCH_A, 'post-1'));
});

test('a user with no registered device is skipped, not failed', async () => {
  const fake = fakeStore({ tokens: [] });
  const msg = fakeMessaging();
  const result = await service.sendWeeklyReminder(
    { churchId: CHURCH_A, force: true },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'no_tokens');
  assert.equal(fake.calls.finish[0].patch.status, 'skipped');
  assert.equal(msg.calls.length, 0);
});

test('delivery stays inside one church and one audience', async () => {
  const fake = fakeStore({ audienceIds: [USER_A, USER_B] });
  const msg = fakeMessaging();
  await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-2' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.deepEqual(fake.calls.audience[0], { churchId: CHURCH_A, preference: 'newsPublished' });
  assert.deepEqual(fake.calls.active[0], { churchId: CHURCH_A, userIds: [USER_A, USER_B], preference: null });
});

test('daily Synaxarium push contains the approved commemoration and opens Notifications', async () => {
  const fake = fakeStore();
  const msg = fakeMessaging();
  const result = await service.sendSynaxariumPush(
    {
      churchId: CHURCH_A,
      copticKey: '1742-4-29',
      titleAr: 'تذكار القديس',
      copticDateAr: '٢٩ برمودة ١٧٤٢ للشهداء',
      summaryAr: 'ملخص معتمد',
      timeZone: 'Africa/Cairo',
    },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'sent');
  assert.equal(fake.calls.claim[0].dedupeKey, `synaxarium:${CHURCH_A}:1742-4-29`);
  assert.equal(msg.calls[0].data.url, '/notifications');
  assert.match(msg.calls[0].notification.body, /تذكار القديس/);
  assert.match(msg.calls[0].notification.body, /٢٩ برمودة/);
  assert.match(msg.calls[0].notification.body, /ملخص معتمد/);
});

test('more than 400 tokens are split into multiple FCM batches', async () => {
  const tokens = Array.from({ length: 401 }, (_, index) => tokenFor(index));
  const fake = fakeStore({ tokens });
  const msg = fakeMessaging();
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-3' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(msg.calls.length, 2);
  assert.equal(msg.calls[0].tokens.length, 400);
  assert.equal(msg.calls[1].tokens.length, 1);
  assert.equal(result.sent, 401);
  assert.equal(result.status, 'sent');
});

test('permanent failures invalidate only the dead token', async () => {
  const tokens = [tokenFor(1), tokenFor(2), tokenFor(3)];
  const fake = fakeStore({ tokens });
  const msg = fakeMessaging((message) => ({
    successCount: 2,
    failureCount: 1,
    responses: message.tokens.map((token, index) =>
      index === 1
        ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
        : { success: true },
    ),
  }));
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-4' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'partial');
  assert.equal(result.sent, 2);
  assert.equal(result.failed, 1);
  assert.deepEqual(fake.calls.invalidate[0].tokens, [tokens[1]]);
  assert.equal(fake.calls.invalidate[0].reason, 'unregistered');
});

test('transient FCM errors fail the batch without invalidating healthy tokens', async () => {
  const fake = fakeStore({ tokens: [tokenFor(1), tokenFor(2)] });
  const msg = fakeMessaging((message) => ({
    successCount: 0,
    failureCount: message.tokens.length,
    responses: message.tokens.map(() => ({ success: false, error: { code: 'messaging/server-unavailable' } })),
  }));
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-5' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'failed');
  assert.equal(fake.calls.invalidate.length, 0);
  assert.equal(fake.calls.finish[0].patch.status, 'failed');
});

test('a thrown transport error is recorded as failed, not thrown', async () => {
  const fake = fakeStore();
  const msg = {
    calls: [],
    messaging: {
      async sendEachForMulticast() { throw new Error('network down'); },
    },
  };
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-6' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'failed');
  assert.equal(fake.calls.invalidate.length, 0);
});

test('weekly reminder is skipped when not due and can be forced', async () => {
  const settings = { ...core.DEFAULT_REMINDER_SETTINGS };
  const fake = fakeStore({ settings });
  const msg = fakeMessaging();
  const now = new Date('2026-11-25T12:00:00Z'); // Wednesday
  const skipped = await service.sendWeeklyReminder(
    { churchId: CHURCH_A },
    { store: fake.store, messaging: msg.messaging, now: () => now },
  );
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.reason, 'not_due');
  assert.equal(msg.calls.length, 0);

  const forced = await service.sendWeeklyReminder(
    { churchId: CHURCH_A, force: true },
    { store: fake.store, messaging: msg.messaging, now: () => now },
  );
  assert.equal(forced.status, 'sent');
  assert.equal(fake.calls.claim[0].dedupeKey, core.weeklyDedupeKey(CHURCH_A, forced.slotKey));
});

test('a disabled weekly reminder never sends even when forced', async () => {
  const fake = fakeStore({ settings: { ...core.DEFAULT_REMINDER_SETTINGS, enabled: false } });
  const msg = fakeMessaging();
  const result = await service.sendWeeklyReminder(
    { churchId: CHURCH_A, force: true },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'disabled');
  assert.equal(msg.calls.length, 0);
});

test('test pushes target the caller only and dedupe per minute', async () => {
  const fake = fakeStore();
  const msg = fakeMessaging();
  const now = new Date('2026-11-27T16:00:10Z');
  await service.sendTestPush(
    { churchId: CHURCH_A, userId: USER_A },
    { store: fake.store, messaging: msg.messaging, now: () => now },
  );
  assert.deepEqual(fake.calls.active[0].userIds, [USER_A]);
  assert.equal(fake.calls.claim[0].dedupeKey, `test:${USER_A}:${Math.floor(now.getTime() / 60000)}`);
  assert.equal(fake.calls.claim[0].scope, 'user');
});

test('the store scopes tokens by church and user and revokes moved tokens', () => {
  const source = read('src/server/push/service.ts');
  assert.match(source, /WHERE t\."churchId" = \$1[\s\S]*t\."userId" = ANY\(\$2::uuid\[\]\)/);
  assert.match(source, /"invalidReason" = 'reassigned'/);
  assert.match(source, /"invalidReason" = 'rotated'/);
  assert.match(source, /ON CONFLICT \("token"\) DO UPDATE SET/);
  assert.match(source, /DELETE FROM "push_device_tokens"/);
  assert.match(source, /COALESCE\(p\."pushEnabled", true\) = true/);
  assert.match(source, /u\."isActive" = true/);
});

test('a new class issue pushes only the snapshot priests with a safe deep link', async () => {
  const fake = fakeStore();
  const msg = fakeMessaging();
  const problemId = '33333333-3333-4333-8333-333333333333';
  const classId = '44444444-4444-4444-8444-444444444444';
  const result = await service.sendClassProblemPush(
    { churchId: CHURCH_A, problemId, classId, priestUserIds: [USER_A, USER_B] },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.equal(result.status, 'sent');
  assert.equal(fake.calls.claim[0].scope, 'problem');
  assert.equal(fake.calls.claim[0].dedupeKey, 'problem:' + CHURCH_A + ':' + problemId);
  assert.deepEqual(fake.calls.active[0].userIds, [USER_A, USER_B]);
  assert.equal(fake.calls.active[0].preference, 'classProblems');
  assert.equal(msg.calls[0].data.url, '/classes/' + classId + '/problems?problem=' + problemId);
  assert.equal(msg.calls[0].notification.title, core.PUSH_COPY.problem.title);
  assert.doesNotMatch(msg.calls[0].notification.body, /وصف|description/i);
});

test('a class issue push is skipped when no priest is assigned', async () => {
  const fake = fakeStore();
  const result = await service.sendClassProblemPush(
    { churchId: CHURCH_A, problemId: '33333333-3333-4333-8333-333333333331', classId: '44444444-4444-4444-8444-444444444441', priestUserIds: [] },
    { store: fake.store, messaging: fakeMessaging().messaging },
  );
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'no_recipients');
  assert.equal(fake.calls.claim.length, 0);
});

test('App Check is a no-op until enforcement is enabled', async () => {
  const previous = process.env.FIREBASE_APP_CHECK_ENFORCED;
  delete process.env.FIREBASE_APP_CHECK_ENFORCED;
  try {
    assert.equal(appCheck.isAppCheckEnforced(), false);
    const result = await appCheck.verifyAppCheckRequest(new Request('https://example.test/api/push/test'));
    assert.equal(result.ok, true);
  } finally {
    if (previous !== undefined) process.env.FIREBASE_APP_CHECK_ENFORCED = previous;
  }
});

test('enforced App Check rejects missing and invalid tokens', async () => {
  const previous = process.env.FIREBASE_APP_CHECK_ENFORCED;
  process.env.FIREBASE_APP_CHECK_ENFORCED = 'true';
  try {
    const missing = await appCheck.verifyAppCheckRequest(new Request('https://example.test/api/push/test'));
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 401);
    assert.equal(missing.code, 'APP_CHECK_REQUIRED');

    const invalid = await appCheck.verifyAppCheckRequest(
      new Request('https://example.test/api/push/test', {
        headers: { 'X-Firebase-AppCheck': 'not-a-real-token' },
      }),
      async () => { throw new Error('invalid'); },
    );
    assert.equal(invalid.ok, false);
    assert.equal(invalid.code, 'APP_CHECK_INVALID');

    let seen = null;
    const valid = await appCheck.verifyAppCheckRequest(
      new Request('https://example.test/api/push/test', {
        headers: { 'X-Firebase-AppCheck': 'verified-token' },
      }),
      async (token) => { seen = token; },
    );
    assert.equal(valid.ok, true);
    assert.equal(seen, 'verified-token');
  } finally {
    if (previous === undefined) delete process.env.FIREBASE_APP_CHECK_ENFORCED;
    else process.env.FIREBASE_APP_CHECK_ENFORCED = previous;
  }
});

test('enforced App Check fails closed when the Admin SDK is not configured', async () => {
  const keys = ['FIREBASE_APP_CHECK_ENFORCED', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'GOOGLE_APPLICATION_CREDENTIALS'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.FIREBASE_APP_CHECK_ENFORCED = 'true';
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  delete process.env.FIREBASE_PRIVATE_KEY;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  try {
    assert.equal(admin.isFirebaseAdminConfigured(), false);
    const result = await appCheck.verifyAppCheckRequest(
      new Request('https://example.test/api/push/test', {
        headers: { 'X-Firebase-AppCheck': 'token' },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.status, 503);
    assert.equal(result.code, 'APP_CHECK_NOT_CONFIGURED');
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('news publishing notifies after insert and never fails the post', () => {
  const route = read('app/api/news/route.ts');
  const insert = route.indexOf('RETURNING *');
  const notify = route.indexOf('await sendNewsPublished(');
  assert.ok(insert > -1 && notify > insert, 'push must run after the insert');
  assert.match(route, /const createdId = \(created as \{ id\?: string \} \| null\)\?\.id/);
  assert.match(route, /isPushDeliveryConfigured\(\)/);
  assert.match(route, /catch \(pushError\)/);
});

test('cron route is secret-guarded and tenant-scoped', () => {
  const route = read('app/api/cron/weekly-reminder/route.ts');
  assert.match(route, /safeEqual\(token, secret\)/);
  assert.match(route, /listActiveTenants\(\)/);
  assert.match(route, /runWithTenant\(tenant/);
  assert.match(route, /sendWeeklyReminder/);
  assert.match(route, /status: 503/);
  assert.match(route, /status: 401/);
});

test('service worker shows generic notifications and validates links', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /addEventListener\("notificationclick"/);
  assert.match(sw, /showNotification\(title, \{/);
  assert.match(sw, /safeNotificationLink\(data\.url\)/);
  assert.match(sw, /startsWith\("\/\/"\)/);
});

test('migration is additive and dedupes per church and event', () => {
  const sql = read('db/tenant/014_push_notifications.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "push_device_tokens"/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_push_delivery_logs_dedupe"/);
  assert.match(sql, /ON "push_delivery_logs" \("churchId", "dedupeKey"\)/);
  assert.match(sql, /WHERE "dedupeKey" IS NOT NULL/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "pushEnabled" boolean NOT NULL DEFAULT true/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "notification_settings"/);
  assert.match(sql, /'Africa\/Cairo'/);
});

test('client requests attach App Check only to API calls', () => {
  const api = read('app/lib/api.ts');
  assert.match(api, /getAppCheckHeaders\(\)/);
  assert.match(api, /endpoint\.startsWith\('\/api\/'\)/);
  const client = read('src/lib/firebase/app-check.ts');
  assert.match(client, /NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED/);
  assert.match(client, /X-Firebase-AppCheck/);
});

test('a stored device token is bound to the signed-in account', () => {
  const messaging = read('src/lib/firebase/messaging.ts');
  assert.match(messaging, /OWNER_STORAGE_KEY/);
  assert.match(messaging, /owner === getStoredUser\(\)\?\.id/);
  assert.match(messaging, /registerPushToken\(token, devId\)/);
  assert.match(messaging, /registerTokenApi\(token, deviceId\(deps\.getStorage\(\)\)\)/);
  assert.match(messaging, /unregisterPushToken\(token\)/);

  const header = read('app/components/AppHeader.tsx');
  assert.match(header, /disablePushNotifications/);
  const logoutStart = header.indexOf('const handleLogout = () =>');
  const logoutEnd = header.indexOf('\n  };', logoutStart);
  const logoutHandler = header.slice(logoutStart, logoutEnd);
  assert.ok(
    logoutHandler.indexOf('disablePushNotifications') < logoutHandler.indexOf('clearStoredAuthAsync()'),
    'push cleanup must start before browser identity cleanup',
  );
  assert.doesNotMatch(logoutHandler, /await\s+disablePushNotifications/);
});

test('notification settings API is privileged and validates values', () => {
  const route = read('app/api/notifications/settings/route.ts');
  assert.match(route, /if \(!access\.privileged\)/);
  assert.match(route, /forbidden\(/);
  assert.match(route, /clampReminderDay\(body\.dayOfWeek\)/);
  assert.match(route, /clampReminderHour\(body\.hour\)/);
  assert.match(route, /clampReminderMinute\(body\.minute\)/);
  assert.match(route, /isSupportedTimezone\(body\.timezone\)/);
  assert.match(route, /saveSettings\(tenant\.churchId, next\)/);
  assert.match(route, /canManage: access\.privileged/);

  assert.equal(core.clampReminderDay(5), 5);
  assert.equal(core.clampReminderDay(7), null);
  assert.equal(core.clampReminderHour(23), 23);
  assert.equal(core.clampReminderHour(24), null);
  assert.equal(core.clampReminderMinute(59), 59);
  assert.equal(core.clampReminderMinute(-1), null);
  assert.equal(core.isSupportedTimezone('Africa/Cairo'), true);
  assert.equal(core.isSupportedTimezone('Mars/Olympus'), false);
});

test('settings page exposes enable, disable and test controls', () => {
  const component = read('app/components/PushSettings.tsx');
  assert.match(component, /enablePushNotifications/);
  assert.match(component, /disablePushNotifications/);
  assert.match(component, /sendTestPush/);
  assert.match(component, /currentPushPermission/);
  assert.match(component, /pushSoundNote/);
  assert.match(component, /canManage && reminder/);
  assert.match(component, /updatePushSettings/);
  assert.match(component, /pushSaveSchedule/);
  assert.match(component, /dayOfWeek/);
  const page = read('app/notifications/page.tsx');
  assert.match(page, /PushSettings/);
  assert.match(page, /pushEnabled/);
  assert.match(page, /weeklyReminder/);
});

test('sendNewsPublished excludes the publisher when excludeUserId is provided', async () => {
  const { store, calls } = fakeStore({ audienceIds: [USER_A, USER_B] });
  const { messaging } = fakeMessaging();
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-exclude', excludeUserId: USER_A },
    { store, messaging },
  );
  assert.equal(result.status, 'sent');
  assert.equal(calls.active.length, 1);
  assert.deepEqual(calls.active[0].userIds, [USER_B]);

  const newsRoute = read('app/api/news/route.ts');
  assert.match(newsRoute, /excludeUserId:\s*authorId/);
  assert.match(newsRoute, /notifyNewsPublishedInApp/);
});

test('sendNewsPublished intersects recipientIds with the church news audience', async () => {
  const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const { store, calls } = fakeStore({ audienceIds: [USER_A, USER_B, other] });
  const { messaging } = fakeMessaging();
  await service.sendNewsPublished(
    {
      churchId: CHURCH_A,
      postId: 'post-service-scope',
      excludeUserId: USER_A,
      recipientIds: [USER_A, USER_B],
    },
    { store, messaging },
  );
  assert.deepEqual(calls.audience[0], { churchId: CHURCH_A, preference: 'newsPublished' });
  assert.deepEqual(calls.active[0].userIds, [USER_B]);

  // A recipient id that is not in the church's opted-in audience is ignored
  // (intersection, never union or widening).
  const second = fakeStore({ audienceIds: [USER_A, USER_B] });
  const secondMsg = fakeMessaging();
  await service.sendNewsPublished(
    {
      churchId: CHURCH_A,
      postId: 'post-service-scope-2',
      recipientIds: [other],
    },
    { store: second.store, messaging: secondMsg.messaging },
  );
  assert.deepEqual(second.calls.active[0].userIds, []);
  assert.equal(second.calls.claim[0].churchId, CHURCH_A);
});

test('a published post pushes to the registered device and logs success', async () => {
  const token = tokenFor(7);
  const fake = fakeStore({ audienceIds: [USER_A, USER_B], tokens: [token] });
  const msg = fakeMessaging();
  const { entries, log } = fakeLog();
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-mobile', excludeUserId: USER_A },
    { store: fake.store, messaging: msg.messaging, log },
  );

  assert.equal(result.status, 'sent');
  assert.equal(result.sent, 1);
  assert.equal(msg.calls.length, 1);
  assert.deepEqual(msg.calls[0].tokens, [token]);
  assert.equal(msg.calls[0].data.kind, 'news');
  assert.equal(msg.calls[0].notification.title, core.PUSH_COPY.news.title);
  assert.equal(msg.calls[0].webpush.fcmOptions.link, '/news');
  assert.deepEqual(fake.calls.active[0].userIds, [USER_B], 'the publisher must be excluded');

  const success = entries.find((entry) => entry.message === 'delivery sent');
  assert.ok(success, 'a successful delivery must be logged');
  assert.equal(success.level, 'info');
  assert.equal(success.meta.sent, 1);
  assert.equal(fake.calls.finish[0].patch.status, 'sent');
  assert.equal(fake.calls.finish[0].patch.sentCount, 1);
  assert.equal(fake.calls.finish[0].patch.errorSummary, null);
});

test('the newsPublished preference is resolved before device tokens are read', async () => {
  const fake = fakeStore({ audienceIds: [USER_B] });
  const msg = fakeMessaging();
  await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-pref' },
    { store: fake.store, messaging: msg.messaging },
  );
  assert.deepEqual(fake.calls.audience[0], {
    churchId: CHURCH_A,
    preference: 'newsPublished',
  });
  assert.deepEqual(fake.calls.active[0].userIds, [USER_B]);

  const source = read('src/server/push/service.ts');
  assert.match(source, /newsPublished: '"newsPublished"'/);
  assert.match(source, /COALESCE\(p\.\$\{column\}, true\) = true/);
  assert.match(source, /COALESCE\(p\."pushEnabled", true\) = true/);
});

test('FCM failures are logged with the provider code and persisted', async () => {
  const fake = fakeStore({ audienceIds: [USER_B], tokens: [tokenFor(1)] });
  const msg = fakeMessaging((message) => ({
    successCount: 0,
    failureCount: message.tokens.length,
    responses: message.tokens.map(() => ({
      success: false,
      error: { code: 'messaging/server-unavailable' },
    })),
  }));
  const { entries, log } = fakeLog();
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-fail' },
    { store: fake.store, messaging: msg.messaging, log },
  );

  assert.equal(result.status, 'failed');
  const failure = entries.find((entry) => entry.message === 'delivery failed');
  assert.ok(failure, 'a failed delivery must be logged');
  assert.equal(failure.level, 'warn');
  assert.equal(failure.meta.failed, 1);
  assert.equal(fake.calls.finish[0].patch.status, 'failed');
  assert.equal(
    fake.calls.finish[0].patch.errorSummary,
    'fcm:messaging/server-unavailable',
  );
});

test('a thrown FCM transport error is logged without invalidating tokens', async () => {
  const fake = fakeStore({ tokens: [tokenFor(1)] });
  const transportError = new Error('network down');
  transportError.name = 'MessagingError';
  const messaging = {
    async sendEachForMulticast() {
      throw transportError;
    },
  };
  const { entries, log } = fakeLog();
  const result = await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-transport' },
    { store: fake.store, messaging, log },
  );

  assert.equal(result.status, 'failed');
  assert.equal(fake.calls.invalidate.length, 0);
  const batchFailure = entries.find((entry) => entry.message === 'fcm batch failed');
  assert.ok(batchFailure, 'the transport failure must be logged');
  assert.equal(batchFailure.meta.errorName, 'MessagingError');
  assert.equal(fake.calls.finish[0].patch.errorSummary, 'fcm:unknown');
});

test('news delivery never targets devices from another church', async () => {
  const seen = [];
  const base = fakeStore();
  const store = {
    ...base.store,
    async audience(churchId) {
      seen.push({ kind: 'audience', churchId });
      return [USER_A];
    },
    async activeTokens(churchId) {
      seen.push({ kind: 'active', churchId });
      return churchId === CHURCH_A ? [tokenFor(1)] : [tokenFor(2)];
    },
  };
  const msg = fakeMessaging();
  await service.sendNewsPublished(
    { churchId: CHURCH_A, postId: 'post-iso' },
    { store, messaging: msg.messaging },
  );

  assert.deepEqual(msg.calls[0].tokens, [tokenFor(1)]);
  assert.ok(seen.every((call) => call.churchId === CHURCH_A));
});

test('audience and in-app news queries never compare the role enum to an unknown label', () => {
  for (const file of ['src/server/push/service.ts', 'src/server/notifications.ts']) {
    const source = read(file);
    assert.doesNotMatch(
      source,
      /u\."role"\s*<>\s*'system'/,
      `${file} must not compare the enum column directly`,
    );
    assert.match(source, /u\."role"::text <> 'system'/, `${file} must cast the role enum to text`);
  }

  const notifications = read('src/server/notifications.ts');
  assert.match(notifications, /COALESCE\(p\."newsPublished", true\) = true/);

  const pushService = read('src/server/push/service.ts');
  assert.match(pushService, /COALESCE\(p\."pushEnabled", true\) = true/);
});

test('the push path never loads firebase-admin/app-check at module load', () => {
  const adminSource = read('src/server/firebase/admin.ts');
  assert.equal(
    /^import[^;]*firebase-admin\/app-check/m.test(adminSource),
    false,
    'a static app-check import breaks push delivery with ERR_REQUIRE_ESM',
  );
  assert.match(adminSource, /await import\("firebase-admin\/app-check"\)/);

  const appCheckSource = read('src/server/push/app-check.ts');
  assert.match(appCheckSource, /\(await getFirebaseAdminAppCheck\(\)\)\.verifyToken\(token\)/);
});
