/**
 * Credential detection for the Firebase Admin SDK.
 *
 * This module deliberately imports nothing from `firebase-admin`: it is safe to
 * load on every route, including the ones that must keep working when the Admin
 * credentials are absent. Loading the SDK itself is deferred to
 * `./admin`, which is imported dynamically only after this check passes.
 *
 * Why it matters: `firebase-admin/auth` pulls in `jwks-rsa`, whose CommonJS
 * `require()` of the ESM-only `jose` build fails inside the server runtime
 * (ERR_REQUIRE_ESM). A static import therefore turned every route that touched
 * the Admin SDK — including the Firebase sign-in exchange — into a 500 even
 * though no credentials were configured and the SDK was never meant to run.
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
