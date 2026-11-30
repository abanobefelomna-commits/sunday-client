import { getFirebaseClientApp } from './client';
import { readFirebaseWebConfig } from './config';

/**
 * Client App Check (opt-in).
 *
 * Enabled only when NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED is "true" and a
 * reCAPTCHA v3 site key is present. When disabled (the default) this module is
 * a no-op, so a half-configured rollout cannot break login or any other API.
 * App Check must stay disabled until the server rollout in
 * docs/PUSH_NOTIFICATIONS.md reaches FIREBASE_APP_CHECK_ENFORCED.
 */
export function isAppCheckClientEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED !== 'true') return false;
  if (!(process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY || '').trim()) return false;
  return readFirebaseWebConfig() !== null;
}

let initPromise: Promise<unknown> | null = null;

async function appCheckInstance(): Promise<unknown> {
  if (!initPromise) {
    initPromise = (async () => {
      const { initializeAppCheck, ReCaptchaV3Provider } = await import('firebase/app-check');
      const siteKey = (process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY || '').trim();
      return initializeAppCheck(getFirebaseClientApp(), {
        provider: new ReCaptchaV3Provider(siteKey),
        isTokenAutoRefreshEnabled: true,
      });
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/**
 * Returns the App Check header for API calls, or an empty object when the
 * feature is disabled or the token cannot be obtained. Callers must never
 * treat a missing header as an authentication substitute.
 */
export async function getAppCheckHeaders(): Promise<Record<string, string>> {
  if (!isAppCheckClientEnabled()) return {};
  try {
    const instance = await appCheckInstance();
    const { getToken } = await import('firebase/app-check');
    const { token } = await getToken(instance as never, false);
    return token ? { 'X-Firebase-AppCheck': token } : {};
  } catch {
    return {};
  }
}
