import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getMessaging, type Messaging } from "firebase-admin/messaging";
import { FIREBASE_PROJECT_ID } from "../../lib/firebase/config";
import { isFirebaseAdminConfigured } from "./admin-config";

/**
 * Server-only Firebase Admin SDK initialisation.
 *
 * Credentials are read from environment variables and never leave the server:
 *   - FIREBASE_SERVICE_ACCOUNT_JSON  full service-account JSON (or base64 JSON)
 *   - FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY  split service-account form
 *   - otherwise Application Default Credentials (GOOGLE_APPLICATION_CREDENTIALS)
 *
 * When no credentials are present the module reports itself as unconfigured and
 * callers must degrade explicitly. It must never be imported from client code.
 */

const ADMIN_APP_NAME = "sunday-school-admin";
const CACHE_KEY = "__ssFirebaseAdmin";

interface AdminCache {
  app: App;
  messaging?: Messaging;
  appCheck?: AppCheckClient;
}

/**
 * Structural view of the App Check client. Keeping the type local means the
 * App Check SDK is never imported (even type-only) by the push path.
 */
export interface AppCheckClient {
  verifyToken(token: string): Promise<unknown>;
}

type AdminGlobal = typeof globalThis & { [CACHE_KEY]?: AdminCache };

const adminGlobal = globalThis as AdminGlobal;

export class FirebaseAdminNotConfiguredError extends Error {
  constructor() {
    super(
      "Firebase Admin SDK is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON (recommended) or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.",
    );
    this.name = "FirebaseAdminNotConfiguredError";
  }
}

function env(name: string): string {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

interface ServiceAccountEnv {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function serviceAccountFromEnv(): ServiceAccountEnv | null {
  const rawJson = env("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (rawJson) {
    const json = rawJson.startsWith("{")
      ? rawJson
      : Buffer.from(rawJson, "base64").toString("utf8");
    const parsed = JSON.parse(json) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (!parsed.client_email || !parsed.private_key) {
      throw new Error(
        "FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.",
      );
    }
    return {
      projectId: parsed.project_id || FIREBASE_PROJECT_ID,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key.replace(/\\n/g, "\n"),
    };
  }

  const clientEmail = env("FIREBASE_CLIENT_EMAIL");
  const privateKey = env("FIREBASE_PRIVATE_KEY");
  if (clientEmail && privateKey) {
    return {
      projectId: env("FIREBASE_ADMIN_PROJECT_ID") || FIREBASE_PROJECT_ID,
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    };
  }

  return null;
}

export { isFirebaseAdminConfigured };

function createAdminApp(): App {
  const existing = getApps().find((app) => app.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const account = serviceAccountFromEnv();
  if (account) {
    if (account.projectId !== FIREBASE_PROJECT_ID) {
      throw new Error(
        `Firebase Admin credentials belong to project "${account.projectId}", expected "${FIREBASE_PROJECT_ID}".`,
      );
    }
    return initializeApp(
      {
        credential: cert({
          projectId: account.projectId,
          clientEmail: account.clientEmail,
          privateKey: account.privateKey,
        }),
        projectId: account.projectId,
      },
      ADMIN_APP_NAME,
    );
  }

  return initializeApp(
    {
      credential: applicationDefault(),
      projectId: env("FIREBASE_ADMIN_PROJECT_ID") || FIREBASE_PROJECT_ID,
    },
    ADMIN_APP_NAME,
  );
}

function adminCache(): AdminCache {
  if (typeof window !== "undefined") {
    throw new Error("Firebase Admin SDK is server-only.");
  }
  const cached = adminGlobal[CACHE_KEY];
  if (cached) return cached;

  const app = createAdminApp();
  const created: AdminCache = { app };
  adminGlobal[CACHE_KEY] = created;
  return created;
}

/** Cloud Messaging client used to deliver push notifications. */
export function getFirebaseAdminMessaging(): Messaging {
  if (!isFirebaseAdminConfigured()) throw new FirebaseAdminNotConfiguredError();
  const cache = adminCache();
  if (!cache.messaging) cache.messaging = getMessaging(cache.app);
  return cache.messaging;
}

/**
 * App Check verifier. App Check complements authentication; it never replaces it.
 *
 * Loaded lazily on purpose: `firebase-admin/app-check` pulls `jwks-rsa`, whose
 * CommonJS entry point `require()`s the ESM-only `jose` build. A static import
 * therefore crashes the whole server bundle with ERR_REQUIRE_ESM at module load
 * — including the push path, which does not use App Check at all. Keeping the
 * SDK behind this call means push delivery loads only `firebase-admin/app` and
 * `firebase-admin/messaging`, while enforced App Check pays the cost on demand.
 */
export async function getFirebaseAdminAppCheck(): Promise<AppCheckClient> {
  if (!isFirebaseAdminConfigured()) throw new FirebaseAdminNotConfiguredError();
  const cache = adminCache();
  if (!cache.appCheck) {
    const { getAppCheck } = await import("firebase-admin/app-check");
    cache.appCheck = getAppCheck(cache.app);
  }
  return cache.appCheck;
}


