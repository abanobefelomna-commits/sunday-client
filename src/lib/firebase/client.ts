import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { readFirebaseWebConfig, type FirebaseWebConfig } from "./config";

/**
 * Browser-only Firebase initialisation for auxiliary features only (web push
 * and App Check). Firebase Authentication is not initialised in the browser.
 *
 * The app is created once per page load and cached on `globalThis` so Fast
 * Refresh / hot reload in development never registers a second Firebase App
 * (which throws `app/duplicate-app`).
 */
const APP_NAME = "sunday-school";
const CACHE_KEY = "__ssFirebaseClient";

interface FirebaseClientCache {
  app: FirebaseApp;
  configKey: string;
}

type FirebaseGlobal = typeof globalThis & {
  [CACHE_KEY]?: FirebaseClientCache;
};

const firebaseGlobal = globalThis as FirebaseGlobal;

function buildConfigKey(config: FirebaseWebConfig): string {
  return `${config.apiKey}|${config.projectId}|${config.messagingSenderId}|${config.appId}`;
}

function createClient(config: FirebaseWebConfig): FirebaseClientCache {
  const existing = getApps().find((app) => app.name === APP_NAME);
  const app = existing ?? initializeApp(config, APP_NAME);
  return { app, configKey: buildConfigKey(config) };
}

export function getFirebaseClientApp(): FirebaseApp {
  return clientCache().app;
}

function clientCache(): FirebaseClientCache {
  if (typeof window === "undefined") {
    throw new Error("Firebase client SDK can only be used in the browser.");
  }

  const config = readFirebaseWebConfig();
  if (!config) {
    throw new Error("Firebase Web App configuration is missing or invalid.");
  }

  const configKey = buildConfigKey(config);
  const cached = firebaseGlobal[CACHE_KEY];
  if (cached && cached.configKey === configKey) return cached;

  const created = createClient(config);
  firebaseGlobal[CACHE_KEY] = created;
  return created;
}

/** Test/teardown helper: forget the cached client without touching Firebase. */
export function resetFirebaseClientCache(): void {
  delete firebaseGlobal[CACHE_KEY];
}
