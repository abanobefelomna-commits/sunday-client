/**
 * Credential detection for the Firebase Admin SDK.
 *
 * This module deliberately imports nothing from `firebase-admin`: it is safe to
 * load on every route, including the ones that must keep working when the Admin
 * credentials are absent. Loading the SDK itself is deferred to
 * `./admin`, which is imported dynamically only after this check passes.
 *
 * Firebase Authentication is not used for member sign-in or session creation.
 * Admin credentials remain optional for push notifications and App Check only.
 */

function env(name: string): string {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

/** True when the Admin SDK has usable credentials (or ADC is expected). */
export function isFirebaseAdminConfigured(): boolean {
  if (env("FIREBASE_SERVICE_ACCOUNT_JSON")) return true;
  if (env("FIREBASE_CLIENT_EMAIL") && env("FIREBASE_PRIVATE_KEY")) return true;
  if (env("GOOGLE_APPLICATION_CREDENTIALS")) return true;
  return false;
}
