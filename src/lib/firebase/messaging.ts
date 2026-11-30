import {
  ApiError,
  getStoredUser,
  registerPushToken,
  unregisterPushToken,
} from '../../../app/lib/api';
import { getFirebaseClientApp } from './client';
import { readFirebaseWebConfig } from './config';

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

const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || '';
const TOKEN_STORAGE_KEY = 'ss_push_token';
const OWNER_STORAGE_KEY = 'ss_push_owner';
const DEVICE_STORAGE_KEY = 'ss_push_device';

export type PushEnableResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'unsupported' | 'not_configured' | 'denied' | 'failed' | 'server' };

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Push needs the public Firebase web config plus a VAPID key. */
export function isPushConfigured(): boolean {
  return VAPID_KEY.trim().length > 0 && readFirebaseWebConfig() !== null;
}

export function currentPushPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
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
    const token = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    const owner = window.localStorage.getItem(OWNER_STORAGE_KEY);
    if (!token || !owner) return null;
    return owner === getStoredUser()?.id ? token : null;
  } catch {
    return null;
  }
}

function deviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_STORAGE_KEY);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(DEVICE_STORAGE_KEY, created);
    return created;
  } catch {
    return 'web';
  }
}

async function serviceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) return existing;
  await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

async function obtainToken(registration: ServiceWorkerRegistration): Promise<string> {
  const [{ getMessaging, getToken }, app] = await Promise.all([
    import('firebase/messaging'),
    Promise.resolve(getFirebaseClientApp()),
  ]);
  return getToken(getMessaging(app), {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration: registration,
  });
}

export async function enablePushNotifications(): Promise<PushEnableResult> {
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };
  if (!isPushConfigured()) return { ok: false, reason: 'not_configured' };

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return { ok: false, reason: 'failed' };
  }
  if (permission !== 'granted') return { ok: false, reason: 'denied' };

  let token: string | null = null;
  try {
    const registration = await serviceWorkerRegistration();
    token = await obtainToken(registration);
    // registerPushToken goes through the shared API client, so it carries the
    // session bearer token, the tenant context and (when enabled) App Check.
    await registerPushToken(token, deviceId());
    const owner = getStoredUser()?.id;
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    if (owner) window.localStorage.setItem(OWNER_STORAGE_KEY, owner);
    return { ok: true, token };
  } catch (error) {
    // The browser obtained a token but the server rejected it; do not leave an
    // unregistered token behind, and surface an auth problem distinctly.
    if (token) await deleteLocalToken().catch(() => undefined);
    if (error instanceof ApiError && error.status === 401) return { ok: false, reason: 'server' };
    return { ok: false, reason: 'failed' };
  }
}

async function deleteLocalToken(): Promise<void> {
  const [{ getMessaging, deleteToken }, app] = await Promise.all([
    import('firebase/messaging'),
    Promise.resolve(getFirebaseClientApp()),
  ]);
  await deleteToken(getMessaging(app));
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(OWNER_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

export async function disablePushNotifications(): Promise<boolean> {
  if (!isPushSupported()) return false;
  const token = storedPushToken();
  try {
    if (token) {
      await unregisterPushToken(token);
    }
    await deleteLocalToken();
    return true;
  } catch {
    return false;
  }
}

/**
 * Foreground messages are shown by the page (the browser does not display a
 * system notification while the site is focused). The service worker handles
 * the background/closed case.
 */
export async function onForegroundPush(
  handler: (payload: { title: string; body: string; url: string }) => void,
): Promise<() => void> {
  if (!isPushSupported() || !isPushConfigured()) return () => undefined;
  const [{ getMessaging, onMessage }, app] = await Promise.all([
    import('firebase/messaging'),
    Promise.resolve(getFirebaseClientApp()),
  ]);
  return onMessage(getMessaging(app), (message) => {
    const data = message.data || {};
    const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications';
    handler({
      title: message.notification?.title || 'إشعار جديد',
      body: message.notification?.body || 'لديك تحديث جديد في التطبيق.',
      url,
    });
  });
}
