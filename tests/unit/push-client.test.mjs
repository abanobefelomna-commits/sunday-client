import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const messaging = await import('../../src/lib/firebase/messaging.ts');
const config = await import('../../src/lib/firebase/config.ts');

const VALID_VAPID_KEY = Buffer.from([0x04, ...Array(64).fill(0x2a)]).toString('base64url');
const SAMPLE_FCM_TOKEN = `fcm-token-${'a'.repeat(60)}`;

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    _map: map,
  };
}

function makeFakeSwContainer(options = {}) {
  const listeners = new Set();
  const activeWorker = options.active === false ? null : { state: 'activated' };
  const installingWorker = options.installingState
    ? {
        state: options.installingState,
        addEventListener(_type, fn) {
          listeners.add(fn);
        },
        removeEventListener(_type, fn) {
          listeners.delete(fn);
        },
        _emit(nextState) {
          this.state = nextState;
          if (nextState === 'activated') {
            reg.active = { state: 'activated' };
          }
          for (const fn of [...listeners]) fn();
        },
      }
    : null;

  const reg = {
    scope: 'https://church.example/',
    active: activeWorker,
    installing: installingWorker,
    waiting: null,
    pushManager: {
      async getSubscription() {
        return options.subscription ?? null;
      },
    },
  };

  let registerCalls = 0;
  let readyCalls = 0;

  return {
    get calls() {
      return { registerCalls, readyCalls };
    },
    reg,
    installingWorker,
    sw: {
      async getRegistration() {
        return options.existing === false ? undefined : reg;
      },
      async register() {
        registerCalls += 1;
        if (options.registerError) throw options.registerError;
        return reg;
      },
      get ready() {
        readyCalls += 1;
        if (options.readyPromise) return options.readyPromise;
        return Promise.resolve(reg);
      },
    },
  };
}

function createHarness(overrides = {}) {
  const storage = overrides.storage ?? makeMemoryStorage();
  const swHarness = overrides.swHarness ?? makeFakeSwContainer();
  const logs = [];
  const calls = {
    requestPermission: 0,
    getMessaging: 0,
    getToken: 0,
    deleteToken: 0,
    registerTokenApi: [],
    unregisterTokenApi: [],
  };

  let permission = overrides.permission ?? 'default';

  const deps = {
    hasWindow: () => true,
    isSecureContext: () => overrides.secureContext ?? true,
    hasBrowserApis: () => overrides.browserApis ?? true,
    getNotificationPermission: () => permission,
    requestNotificationPermission: async () => {
      calls.requestPermission += 1;
      if (overrides.onRequestPermission) {
        permission = await overrides.onRequestPermission();
      } else {
        permission = overrides.promptResult ?? 'granted';
      }
      return permission;
    },
    getServiceWorkerContainer: () => swHarness.sw,
    readFirebaseConfig: () =>
      overrides.firebaseConfig !== undefined
        ? overrides.firebaseConfig
        : {
            apiKey: 'AIzaSyTestPublicKey123',
            authDomain: `${config.FIREBASE_PROJECT_ID}.firebaseapp.com`,
            projectId: config.FIREBASE_PROJECT_ID,
            messagingSenderId: '123456789012',
            appId: '1:123456789012:web:abcdef123456',
          },
    readVapidKey: () =>
      overrides.vapidKey !== undefined ? overrides.vapidKey : VALID_VAPID_KEY,
    getFirebaseApp: () => ({ name: 'sunday-school' }),
    loadMessagingSdk: async () => ({
      isSupported: async () =>
        overrides.sdkSupported !== undefined ? overrides.sdkSupported : true,
      getMessaging: (app) => {
        calls.getMessaging += 1;
        return { app };
      },
      getToken: async (_msg, opts) => {
        calls.getToken += 1;
        if (overrides.onGetToken) return overrides.onGetToken(opts);
        return overrides.token ?? SAMPLE_FCM_TOKEN;
      },
      deleteToken: async () => {
        calls.deleteToken += 1;
        return true;
      },
      onMessage: () => () => undefined,
    }),
    registerTokenApi: async (token, devId) => {
      calls.registerTokenApi.push({ token, devId });
      if (overrides.onRegisterApi) await overrides.onRegisterApi(token, devId);
    },
    unregisterTokenApi: async (token) => {
      calls.unregisterTokenApi.push(token);
    },
    getOwnerId: () => overrides.ownerId ?? 'user-1',
    refreshOwnerId: async () => overrides.ownerId ?? 'user-1',
    getStorage: () => storage,
    log: (level, message, meta) => {
      logs.push({ level, message, meta });
    },
  };

  return {
    client: messaging.createPushClient(deps),
    calls,
    logs,
    storage,
    swHarness,
    setPermission(next) {
      permission = next;
    },
  };
}

test('supported browser with granted permission registers without re-prompting', async () => {
  const h = createHarness({ permission: 'granted' });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, true);
  assert.equal(result.token, SAMPLE_FCM_TOKEN);
  assert.equal(h.calls.requestPermission, 0);
  assert.equal(h.calls.getToken, 1);
  assert.equal(h.calls.registerTokenApi.length, 1);
  assert.equal(h.storage.getItem('ss_push_token'), SAMPLE_FCM_TOKEN);
  assert.equal(h.storage.getItem('ss_push_owner'), 'user-1');
});

test('supported browser with default permission prompts once and registers', async () => {
  const h = createHarness({ permission: 'default', promptResult: 'granted' });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, true);
  assert.equal(h.calls.requestPermission, 1);
  assert.equal(h.calls.registerTokenApi.length, 1);
});

test('auto-sync with requestPermission=false never prompts when permission is default', async () => {
  const h = createHarness({ permission: 'default' });
  const result = await h.client.enablePushNotifications({ requestPermission: false });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'permission_required');
  assert.equal(h.calls.requestPermission, 0);
  assert.equal(h.calls.getToken, 0);
});

test('unsupported browser fails cleanly with explicit message', async () => {
  const h = createHarness({ browserApis: false });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported');
  assert.equal(messaging.getPushErrorMessage(result.reason, 'ar'), 'المتصفح لا يدعم الإشعارات.');
  assert.equal(h.calls.requestPermission, 0);
  assert.equal(h.calls.getToken, 0);
});

test('insecure HTTP context returns https_required before checking APIs', async () => {
  const h = createHarness({ secureContext: false, browserApis: false });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'https_required');
  assert.match(messaging.getPushErrorMessage(result.reason, 'ar'), /HTTPS/);
});

test('denied permission returns denied without re-requesting permission', async () => {
  const h = createHarness({ permission: 'denied' });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'denied');
  assert.equal(h.calls.requestPermission, 0);
  assert.match(messaging.getPushErrorMessage(result.reason, 'ar'), /رفض إذن الإشعارات/);
});

test('service worker registration failure stops before getToken and reports sw_failed', async () => {
  const swHarness = makeFakeSwContainer({
    existing: false,
    registerError: new Error('sw 404'),
  });
  const h = createHarness({ permission: 'granted', swHarness });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'sw_failed');
  assert.equal(h.calls.getToken, 0);
  assert.equal(messaging.getPushErrorMessage(result.reason, 'ar'), 'تعذر تحميل خدمة الإشعارات.');
});

test('service worker in installing state is awaited until active before getToken', async () => {
  let resolveReady;
  const readyPromise = new Promise((r) => {
    resolveReady = r;
  });
  const swHarness = makeFakeSwContainer({
    active: false,
    installingState: 'installing',
    readyPromise,
  });

  let sawActiveAtGetToken = false;
  const h = createHarness({
    permission: 'granted',
    swHarness,
    onGetToken: (opts) => {
      sawActiveAtGetToken = Boolean(opts.serviceWorkerRegistration?.active);
      return SAMPLE_FCM_TOKEN;
    },
  });

  const pending = h.client.enablePushNotifications();
  setTimeout(() => {
    swHarness.installingWorker._emit('activated');
    resolveReady(swHarness.reg);
  }, 15);

  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(sawActiveAtGetToken, true);
});

test('Firebase Messaging isSupported()=false returns messaging_unsupported', async () => {
  const h = createHarness({ permission: 'granted', sdkSupported: false });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'messaging_unsupported');
  assert.equal(h.calls.getMessaging, 0);
  assert.equal(h.calls.getToken, 0);
});

test('missing or invalid VAPID key returns not_configured', async () => {
  const missing = createHarness({ permission: 'granted', vapidKey: '' });
  const r1 = await missing.client.enablePushNotifications();
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'not_configured');
  assert.equal(missing.calls.getToken, 0);

  const invalid = createHarness({ permission: 'granted', vapidKey: 'not-a-valid-vapid-key' });
  const r2 = await invalid.client.enablePushNotifications();
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'not_configured');
  assert.equal(messaging.isValidVapidKey(VALID_VAPID_KEY), true);
  assert.equal(messaging.isValidVapidKey('short'), false);
});

test('a standard-base64 VAPID key is accepted, not treated as unconfigured', async () => {
  // Same 65-byte P-256 point, encoded with the standard alphabet (`+` / `/`).
  const standardBase64 = Buffer.from([0x04, ...Array(64).fill(0xfb)]).toString('base64');
  assert.ok(standardBase64.includes('+') || standardBase64.includes('/'));
  assert.equal(messaging.isValidVapidKey(standardBase64), true);

  const h = createHarness({ permission: 'granted', vapidKey: standardBase64 });
  const result = await h.client.enablePushNotifications();
  assert.equal(result.ok, true);
  assert.equal(h.calls.getToken, 1);
});

test('Firebase config requires messagingSenderId for messaging', () => {
  const problem = config.firebaseWebConfigProblem({
    apiKey: 'k',
    authDomain: `${config.FIREBASE_PROJECT_ID}.firebaseapp.com`,
    projectId: config.FIREBASE_PROJECT_ID,
    appId: '1:1:web:1',
  });
  assert.ok(problem);
  assert.ok(problem.missing.includes('messagingSenderId'));
});

test('getToken failure returns token_failed and never calls register API or logs secrets', async () => {
  const h = createHarness({
    permission: 'granted',
    onGetToken: async () => {
      const err = new Error(`Network blocked for ${VALID_VAPID_KEY}`);
      err.code = 'messaging/token-subscribe-failed';
      throw err;
    },
  });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'token_failed');
  assert.equal(h.calls.registerTokenApi.length, 0);

  const serialized = JSON.stringify(h.logs);
  assert.equal(serialized.includes(VALID_VAPID_KEY), false);
  assert.equal(serialized.includes('AIzaSyTestPublicKey123'), false);
  assert.equal(serialized.includes(SAMPLE_FCM_TOKEN), false);
  assert.match(serialized, /stage=get_token/);
});

test('API registration failure deletes local token and returns retryable server error', async () => {
  const h = createHarness({
    permission: 'granted',
    onRegisterApi: async () => {
      throw new Error('HTTP 500');
    },
  });
  const result = await h.client.enablePushNotifications();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'server');
  assert.equal(h.calls.deleteToken, 1);
  assert.equal(h.storage.getItem('ss_push_token'), null);
  assert.equal(
    messaging.getPushErrorMessage(result.reason, 'ar'),
    'تعذر تسجيل الجهاز، ويمكن المحاولة مرة أخرى.',
  );
});

test('retry succeeds after a transient failure', async () => {
  let attempt = 0;
  const h = createHarness({
    permission: 'granted',
    onRegisterApi: async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('temporary network error');
    },
  });

  const first = await h.client.enablePushNotifications();
  assert.equal(first.ok, false);
  assert.equal(first.reason, 'server');

  const second = await h.client.enablePushNotifications();
  assert.equal(second.ok, true);
  assert.equal(second.token, SAMPLE_FCM_TOKEN);
  assert.equal(h.storage.getItem('ss_push_token'), SAMPLE_FCM_TOKEN);
});

test('next.config.ts CSP allows Firebase Installations and FCM Registration endpoints', () => {
  const nextConfig = readFileSync(resolve(process.cwd(), 'next.config.ts'), 'utf8');
  assert.match(nextConfig, /https:\/\/firebaseinstallations\.googleapis\.com/);
  assert.match(nextConfig, /https:\/\/fcmregistrations\.googleapis\.com/);
  assert.match(nextConfig, /https:\/\/fcm\.googleapis\.com/);
});
