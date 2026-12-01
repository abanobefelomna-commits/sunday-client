import { query, queryOne } from '../db';
import { isFirebaseAdminConfigured } from '../firebase/admin-config';
import { createPushStore, type PushDeps } from './service';

/** True when the Admin SDK can actually deliver a push. */
export function isPushDeliveryConfigured(): boolean {
  return isFirebaseAdminConfigured();
}

/**
 * Build the push dependencies.
 *
 * The Admin SDK is imported lazily so that a deployment without Firebase Admin
 * credentials never loads `firebase-admin` at all: a static import makes the
 * whole route fail to start (`jwks-rsa` requires the ESM-only `jose` build).
 * Callers must check `isPushDeliveryConfigured()` before awaiting this.
 */
export async function pushDeps(): Promise<PushDeps> {
  const { getFirebaseAdminMessaging } = await import('../firebase/admin');
  return {
    store: createPushStore({ query, queryOne }),
    messaging: getFirebaseAdminMessaging(),
  };
}
