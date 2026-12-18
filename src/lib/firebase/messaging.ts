import {
  ApiError,
  getCurrentUser,
  getStoredUser,
  registerPushToken,
  unregisterPushToken,
} from '../../../app/lib/api';
import { getFirebaseClientApp } from './client';
import { firebaseWebConfigProblem, readFirebaseWebConfig } from './config';
import {
  clearStoredPushToken,
  PUSH_OWNER_STORAGE_KEY,
  PUSH_TOKEN_STORAGE_KEY,
  takeStoredPushTokenForOwner,
} from '../../../app/lib/push-token-storage';

/**
 * Browser side of Web Push / FCM.
 *
 * Everything Firebase-related is imported lazily so the SDK is only downloaded
 * after the person explicitly enables notifications. Registration is stored on
 * the server per user + church; the browser never talks to our database.
 *
 * Platform limits (documented, not promised):
 *  - Notification permission is per browser profile and can be revoked from
 *    browser settings at any time; the app can only observe the result.
 *  - Sound depends on the OS/browser/device (silent mode, focus modes, Do Not
 *    Disturb, per-site sound settings). A push arrives silently when the
 *    platform decides so; the app cannot force a sound.
 *  - On iOS/iPadOS web push requires iOS 16.4+ AND the site added to the Home
 *    Screen. In a normal Safari tab `PushManager` is unavailable.
 *  - Background/closed delivery is performed by the browser's push service;
 *    the page must be closed for it to count as a real background test.
 */

const DEVICE_STORAGE_KEY = 'ss_push_device';
const SW_READY_TIMEOUT_MS = 15_000;

export type PushFailureReason =
  | 'unsupported'
  | 'https_required'
  | 'not_configured'
  | 'messaging_unsupported'
  | 'denied'
  | 'permission_dismissed'
  | 'permission_required'
  | 'sw_failed'
  | 'token_failed'
  | 'auth_required'
  | 'server'
  | 'failed';

export type PushEnableResult =
  | { ok: true; token: string }
  | { ok: false; reason: PushFailureReason; stage?: string };

export interface EnablePushOptions {
  /**
   * When false, never triggers `Notification.requestPermission()` if the
   * current permission is `'default'`. Used for silent sync when permission
   * was already granted in an earlier session.
   */
  requestPermission?: boolean;
}

export interface PushMessagingSdk {
  isSupported: () => Promise<boolean>;
  getMessaging: (app: unknown) => unknown;
  getToken: (
    messaging: unknown,
    options: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration },
  ) => Promise<string>;
  deleteToken: (messaging: unknown) => Promise<boolean>;
  onMessage: (
    messaging: unknown,
    handler: (message: {
      notification?: { title?: string; body?: string };
      data?: Record<string, string>;
    }) => void,
  ) => () => void;
}

export interface PushClientDeps {
  hasWindow: () => boolean;
  isSecureContext: () => boolean;
  hasBrowserApis: () => boolean;
  getNotificationPermission: () => NotificationPermission;
  requestNotificationPermission: () => Promise<NotificationPermission>;
  getServiceWorkerContainer: () => ServiceWorkerContainer | null;
  readFirebaseConfig: typeof readFirebaseWebConfig;
  readVapidKey: () => string;
  getFirebaseApp: () => unknown;
  loadMessagingSdk: () => Promise<PushMessagingSdk>;
  registerTokenApi: (token: string, devId: string) => Promise<void>;
  unregisterTokenApi: (token: string) => Promise<void>;
  getOwnerId: () => string | undefined;
  refreshOwnerId: () => Promise<string | undefined>;
  getStorage: () => Storage | null;
  log?: (level: 'info' | 'warn', message: string, meta?: Record<string, unknown>) => void;
}

class PushStageError extends Error {
  readonly stage: string;
  readonly reason: PushFailureReason;
  readonly causeError?: unknown;

  constructor(stage: string, reason: PushFailureReason, message: string, causeError?: unknown) {
    super(message);
    this.name = 'PushStageError';
    this.stage = stage;
    this.reason = reason;
    this.causeError = causeError;
  }
}

function readVapidKeyEnv(): string {
  return (process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || '').trim();
}

/**
 * Web Push VAPID public keys are 65-byte uncompressed ECDSA P-256 points
 * encoded as URL-safe base64 (first byte 0x04).
 */
export function isValidVapidKey(key: string): boolean {
  const trimmed = key.trim();
  // Firebase Console emits URL-safe base64 (`-`/`_`), but a key pasted from a
  // standard-base64 source (`+`/`/`) is the same key and must not be rejected.
  if (!trimmed || !/^[A-Za-z0-9_+/-]+={0,2}$/.test(trimmed)) return false;
  try {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const decoded = atob(`${normalized}${pad}`);
    return decoded.length === 65 && decoded.charCodeAt(0) === 0x04;
  } catch {
    return false;
  }
}

function safeErrorMeta(error: unknown): Record<string, unknown> {
  if (error instanceof ApiError) {
    return { status: error.status, apiCode: error.code ?? 'none' };
  }
  if (error && typeof error === 'object') {
    const err = error as { name?: unknown; code?: unknown };
    return {
      errorName: typeof err.name === 'string' ? err.name : 'Error',
      errorCode: typeof err.code === 'string' ? err.code : 'unknown',
    };
  }
  return { errorName: 'unknown' };
}

function defaultLog(level: 'info' | 'warn', message: string, meta?: Record<string, unknown>): void {
  if (typeof console === 'undefined') return;
  const logger = level === 'warn' ? console.warn : console.info;
  if (meta) logger(`[push] ${message}`, meta);
  else logger(`[push] ${message}`);
}

export function isSecurePushContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.isSecureContext === 'boolean') return window.isSecureContext;
  const { protocol, hostname } = window.location;
  return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Push needs a complete Firebase web config (including messagingSenderId) and a valid VAPID key. */
export function isPushConfigured(): boolean {
  const vapid = readVapidKeyEnv();
  return isValidVapidKey(vapid) && readFirebaseWebConfig() !== null;
}

export function currentPushPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export function getPushErrorMessage(
  reason: PushFailureReason,
  locale: 'ar' | 'en' = 'ar',
): string {
  if (locale === 'en') {
    switch (reason) {
      case 'unsupported':
      case 'messaging_unsupported':
        return 'This browser does not support push notifications.';
      case 'https_required':
        return 'HTTPS is required to enable push notifications.';
      case 'not_configured':
        return 'Push notifications are not configured yet.';
      case 'denied':
        return 'Notification permission is blocked in browser settings. Allow it in site settings and try again.';
      case 'permission_dismissed':
      case 'permission_required':
        return 'Notification permission was not granted. You can try again.';
      case 'sw_failed':
        return 'Could not load the notification service. Refresh the page and try again.';
      case 'auth_required':
        return 'Please sign in first to register this device.';
      case 'token_failed':
      case 'server':
      case 'failed':
      default:
        return 'Could not register this device. You can try again.';
    }
  }

  switch (reason) {
    case 'unsupported':
    case 'messaging_unsupported':
      return 'المتصفح لا يدعم الإشعارات.';
    case 'https_required':
      return 'الموقع يحتاج إلى HTTPS لتفعيل الإشعارات.';
    case 'not_configured':
      return 'خدمة الإشعارات غير مهيأة حاليًا.';
    case 'denied':
      return 'تم رفض إذن الإشعارات من إعدادات المتصفح.';
    case 'permission_dismissed':
    case 'permission_required':
      return 'لم يتم منح إذن الإشعارات. يمكنك المحاولة مرة أخرى.';
    case 'sw_failed':
      return 'تعذر تحميل خدمة الإشعارات.';
    case 'auth_required':
      return 'يرجى تسجيل الدخول أولًا لتسجيل هذا الجهاز.';
    case 'token_failed':
    case 'server':
    case 'failed':
    default:
      return 'تعذر تسجيل الجهاز، ويمكن المحاولة مرة أخرى.';
  }
}

/**
 * The token stored on this browser, but only while it still belongs to the
 * signed-in account. After a logout or an account switch the previous owner's
 * token is ignored, so the UI never claims another person's device is enabled.
 * Registering the same device for the new account reassigns the token on the
 * server and invalidates it for the previous owner.
 */
export function storedPushToken(): string | null {
  try {
    const token = window.localStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
    const owner = window.localStorage.getItem(PUSH_OWNER_STORAGE_KEY);
    if (!token || !owner) return null;
    return owner === getStoredUser()?.id ? token : null;
  } catch {
    return null;
  }
}

function deviceId(storage?: Storage | null): string {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return 'web';
    const existing = store.getItem(DEVICE_STORAGE_KEY);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    store.setItem(DEVICE_STORAGE_KEY, created);
    return created;
  } catch {
    return 'web';
  }
}

async function waitForActiveServiceWorker(
  sw: ServiceWorkerContainer,
  reg: ServiceWorkerRegistration,
): Promise<ServiceWorkerRegistration> {
  if (reg.active) return reg;

  const incoming = reg.installing ?? reg.waiting;
  const activated = new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Service worker activation timed out'));
    }, SW_READY_TIMEOUT_MS);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    if (incoming) {
      const onStateChange = () => {
        if (incoming.state === 'activated' || reg.active) {
          incoming.removeEventListener?.('statechange', onStateChange);
          finish(() => resolve(reg));
        } else if (incoming.state === 'redundant') {
          incoming.removeEventListener?.('statechange', onStateChange);
          finish(() => reject(new Error('Service worker became redundant during install')));
        }
      };
      incoming.addEventListener?.('statechange', onStateChange);
    }

    void sw.ready
      .then((readyReg) => {
        if (readyReg?.active) {
          finish(() => resolve(readyReg));
        }
      })
      .catch((err) => {
        finish(() => reject(err));
      });
  });

  const resolved = await activated;
  if (!resolved.active) {
    throw new Error('Service worker registration has no active worker');
  }
  return resolved;
}

async function ensureServiceWorkerRegistration(
  sw: ServiceWorkerContainer,
): Promise<ServiceWorkerRegistration> {
  let reg = await sw.getRegistration('/');
  if (!reg) {
    reg = await sw.register('/sw.js', { scope: '/' });
  }
  return waitForActiveServiceWorker(sw, reg);
}

function defaultDeps(): PushClientDeps {
  return {
    hasWindow: () => typeof window !== 'undefined',
    isSecureContext: isSecurePushContext,
    hasBrowserApis: isPushSupported,
    getNotificationPermission: () => Notification.permission,
    requestNotificationPermission: () => Notification.requestPermission(),
    getServiceWorkerContainer: () =>
      typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null,
    readFirebaseConfig: readFirebaseWebConfig,
    readVapidKey: readVapidKeyEnv,
    getFirebaseApp: () => getFirebaseClientApp(),
    loadMessagingSdk: async () => {
      const mod = await import('firebase/messaging');
      return {
        isSupported: mod.isSupported,
        getMessaging: mod.getMessaging as PushMessagingSdk['getMessaging'],
        getToken: mod.getToken as PushMessagingSdk['getToken'],
        deleteToken: mod.deleteToken as PushMessagingSdk['deleteToken'],
        onMessage: mod.onMessage as PushMessagingSdk['onMessage'],
      };
    },
    registerTokenApi: (token, devId) => registerPushToken(token, devId),
    unregisterTokenApi: (token) => unregisterPushToken(token),
    getOwnerId: () => getStoredUser()?.id,
    refreshOwnerId: async () => {
      const user = await getCurrentUser().catch(() => null);
      return user?.id;
    },
    getStorage: () => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    },
    log: defaultLog,
  };
}

export function createPushClient(deps: PushClientDeps) {
  const log = deps.log ?? defaultLog;
  let inFlightEnable: Promise<PushEnableResult> | null = null;

  function clearStoredTokenState(): void {
    clearStoredPushToken(deps.getStorage());
  }

  async function deleteLocalToken(registration?: ServiceWorkerRegistration | null): Promise<void> {
    try {
      const sdk = await deps.loadMessagingSdk();
      if (await sdk.isSupported().catch(() => false)) {
        const app = deps.getFirebaseApp();
        await sdk.deleteToken(sdk.getMessaging(app));
        return;
      }
    } catch {
      // `deleteToken` tries to register `/firebase-messaging-sw.js` if `getToken`
      // did not run in this page load; fall back to unsubscribing our `/sw.js`
      // PushSubscription directly.
    } finally {
      clearStoredTokenState();
    }

    try {
      const sw = deps.getServiceWorkerContainer();
      const reg = registration ?? (sw ? await sw.getRegistration('/') : undefined);
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch {
      // best-effort cleanup
    }
  }

  async function runEnable(options?: EnablePushOptions): Promise<PushEnableResult> {
    if (!deps.hasWindow()) {
      return { ok: false, reason: 'unsupported', stage: 'environment' };
    }

    if (!deps.isSecureContext()) {
      log('warn', 'stage=secure_context ok=false', { reason: 'https_required' });
      return { ok: false, reason: 'https_required', stage: 'secure_context' };
    }

    if (!deps.hasBrowserApis()) {
      log('warn', 'stage=browser_support ok=false', { reason: 'unsupported' });
      return { ok: false, reason: 'unsupported', stage: 'browser_support' };
    }

    const vapidKey = deps.readVapidKey().trim();
    const firebaseConfig = deps.readFirebaseConfig();
    if (!firebaseConfig || !vapidKey || !isValidVapidKey(vapidKey)) {
      const problem = firebaseWebConfigProblem(firebaseConfig ?? {});
      log('warn', 'stage=config ok=false', {
        reason: 'not_configured',
        hasFirebaseConfig: Boolean(firebaseConfig),
        hasVapidKey: vapidKey.length > 0,
        validVapidKey: isValidVapidKey(vapidKey),
        missingCount: problem?.missing.length ?? 0,
        projectMismatch: Boolean(problem?.projectMismatch),
      });
      return { ok: false, reason: 'not_configured', stage: 'config' };
    }

    let sdk: PushMessagingSdk;
    try {
      sdk = await deps.loadMessagingSdk();
      const supportedBySdk = await sdk.isSupported();
      if (!supportedBySdk) {
        log('warn', 'stage=firebase_is_supported ok=false', { reason: 'messaging_unsupported' });
        return { ok: false, reason: 'messaging_unsupported', stage: 'firebase_is_supported' };
      }
    } catch (error) {
      log('warn', 'stage=firebase_is_supported ok=false', {
        reason: 'messaging_unsupported',
        ...safeErrorMeta(error),
      });
      return { ok: false, reason: 'messaging_unsupported', stage: 'firebase_is_supported' };
    }

    let permission: NotificationPermission;
    try {
      permission = deps.getNotificationPermission();
      if (permission === 'denied') {
        log('info', 'stage=permission ok=false', { state: 'denied' });
        return { ok: false, reason: 'denied', stage: 'permission' };
      }
      if (permission !== 'granted') {
        if (options?.requestPermission === false) {
          log('info', 'stage=permission ok=false', { state: 'permission_required' });
          return { ok: false, reason: 'permission_required', stage: 'permission' };
        }
        permission = await deps.requestNotificationPermission();
      }
    } catch (error) {
      log('warn', 'stage=permission ok=false', safeErrorMeta(error));
      return { ok: false, reason: 'failed', stage: 'permission' };
    }

    if (permission === 'denied') {
      log('info', 'stage=permission ok=false', { state: 'denied_after_prompt' });
      return { ok: false, reason: 'denied', stage: 'permission' };
    }
    if (permission !== 'granted') {
      log('info', 'stage=permission ok=false', { state: 'dismissed' });
      return { ok: false, reason: 'permission_dismissed', stage: 'permission' };
    }

    let registration: ServiceWorkerRegistration | null = null;
    try {
      const sw = deps.getServiceWorkerContainer();
      if (!sw) {
        throw new PushStageError('service_worker', 'unsupported', 'ServiceWorker API missing');
      }
      registration = await ensureServiceWorkerRegistration(sw);
    } catch (error) {
      if (error instanceof PushStageError) {
        log('warn', `stage=${error.stage} ok=false`, safeErrorMeta(error.causeError ?? error));
        return { ok: false, reason: error.reason, stage: error.stage };
      }
      log('warn', 'stage=service_worker ok=false', safeErrorMeta(error));
      return { ok: false, reason: 'sw_failed', stage: 'service_worker' };
    }

    let token = '';
    try {
      const app = deps.getFirebaseApp();
      const messaging = sdk.getMessaging(app);
      token = await sdk.getToken(messaging, {
        vapidKey,
        serviceWorkerRegistration: registration,
      });
      if (typeof token !== 'string' || token.trim().length === 0) {
        throw new Error('Empty FCM token returned');
      }
      token = token.trim();
    } catch (error) {
      const meta = safeErrorMeta(error);
      log('warn', 'stage=get_token ok=false', meta);
      if (
        meta.errorCode === 'messaging/permission-blocked' ||
        meta.errorName === 'NotAllowedError'
      ) {
        return { ok: false, reason: 'denied', stage: 'get_token' };
      }
      return { ok: false, reason: 'token_failed', stage: 'get_token' };
    }

    try {
      // registerPushToken goes through the shared API client, so it carries the
      // session bearer token, the tenant context and (when enabled) App Check.
      await deps.registerTokenApi(token, deviceId(deps.getStorage()));
    } catch (error) {
      log('warn', 'stage=register_api ok=false', safeErrorMeta(error));
      // The browser obtained a token but the server rejected it; do not leave an
      // unregistered token behind, and surface an auth problem distinctly.
      await deleteLocalToken(registration).catch(() => undefined);
      if (error instanceof ApiError && error.status === 401 && error.code !== 'APP_CHECK_REQUIRED') {
        return { ok: false, reason: 'auth_required', stage: 'register_api' };
      }
      return { ok: false, reason: 'server', stage: 'register_api' };
    }

    try {
      const store = deps.getStorage();
      let owner = deps.getOwnerId();
      if (!owner) {
        owner = await deps.refreshOwnerId();
      }
      if (store) {
        store.setItem(PUSH_TOKEN_STORAGE_KEY, token);
        if (owner) store.setItem(PUSH_OWNER_STORAGE_KEY, owner);
        else store.removeItem(PUSH_OWNER_STORAGE_KEY);
      }
    } catch {
      // Storage failure must not fail registration that already succeeded on server.
    }

    log('info', 'stage=complete ok=true');
    return { ok: true, token };
  }

  return {
    async enablePushNotifications(options?: EnablePushOptions): Promise<PushEnableResult> {
      if (inFlightEnable) {
        const previous = await inFlightEnable;
        if (previous.ok || options?.requestPermission === false || previous.reason !== 'permission_required') {
          return previous;
        }
      }
      const promise = runEnable(options).finally(() => {
        if (inFlightEnable === promise) inFlightEnable = null;
      });
      inFlightEnable = promise;
      return promise;
    },

    async disablePushNotifications(expectedOwnerId?: string | null): Promise<boolean> {
      if (!deps.hasBrowserApis()) return false;
      const store = deps.getStorage();
      const token = (() => {
        try {
          const ownerId = expectedOwnerId ?? deps.getOwnerId();
          return ownerId ? takeStoredPushTokenForOwner(ownerId, store) : null;
        } catch {
          return null;
        }
      })();

      let unregister: Promise<boolean> = Promise.resolve(true);
      if (token) {
        unregister = deps.unregisterTokenApi(token).then(
          () => true,
          (error) => {
            log('warn', 'stage=unregister_api ok=false', safeErrorMeta(error));
            return false;
          },
        );
      }
      // Remove the device's cached owner/token before either remote API or
      // Firebase SDK work can wait. This prevents the next account from
      // inheriting the prior account's local push registration.
      clearStoredTokenState();
      const [serverOk] = await Promise.all([
        unregister,
        deleteLocalToken().catch(() => undefined),
      ]);
      return serverOk;
    },

    async onForegroundPush(
      handler: (payload: { title: string; body: string; url: string }) => void,
    ): Promise<() => void> {
      if (
        !deps.hasWindow() ||
        !deps.isSecureContext() ||
        !deps.hasBrowserApis() ||
        !deps.readFirebaseConfig() ||
        !isValidVapidKey(deps.readVapidKey())
      ) {
        return () => undefined;
      }

      try {
        const sdk = await deps.loadMessagingSdk();
        if (!(await sdk.isSupported())) return () => undefined;
        const app = deps.getFirebaseApp();
        return sdk.onMessage(sdk.getMessaging(app), (message) => {
          const data = message.data || {};
          const url =
            typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications';
          handler({
            title: message.notification?.title || 'إشعار جديد',
            body: message.notification?.body || 'لديك تحديث جديد في التطبيق.',
            url,
          });
        });
      } catch (error) {
        log('warn', 'stage=foreground_listener ok=false', safeErrorMeta(error));
        return () => undefined;
      }
    },
  };
}

let defaultClient: ReturnType<typeof createPushClient> | null = null;
function getDefaultClient() {
  if (!defaultClient) {
    defaultClient = createPushClient(defaultDeps());
  }
  return defaultClient;
}

export function enablePushNotifications(options?: EnablePushOptions): Promise<PushEnableResult> {
  return getDefaultClient().enablePushNotifications(options);
}

export function disablePushNotifications(expectedOwnerId?: string | null): Promise<boolean> {
  return getDefaultClient().disablePushNotifications(expectedOwnerId);
}

/**
 * Foreground messages are shown by the page (the browser does not display a
 * system notification while the site is focused). The service worker handles
 * the background/closed case.
 */
export function onForegroundPush(
  handler: (payload: { title: string; body: string; url: string }) => void,
): Promise<() => void> {
  return getDefaultClient().onForegroundPush(handler);
}
