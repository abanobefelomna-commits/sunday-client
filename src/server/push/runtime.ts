import { query, queryOne } from '../db';
import {
  getFirebaseAdminMessaging,
  isFirebaseAdminConfigured,
} from '../firebase/admin';
import { createPushStore, type PushDeps } from './service';

/** True when the Admin SDK can actually deliver a push. */
export function isPushDeliveryConfigured(): boolean {
  return isFirebaseAdminConfigured();
}

export function pushDeps(): PushDeps {
  return {
    store: createPushStore({ query, queryOne }),
    messaging: getFirebaseAdminMessaging(),
  };
}
