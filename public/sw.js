/* Sunday for Coptic Orthodox Churches service worker.
 *
 * Only immutable, content-hashed production chunks and the public offline
 * shell are cached. Documents, RSC payloads, APIs, and user or tenant data are
 * always fetched from the network.
 */

const scriptUrl = new URL(self.location.href);
const rawBuildId = scriptUrl.searchParams.get("build") || "legacy";
const BUILD_ID = rawBuildId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "legacy";
const IS_PRODUCTION = scriptUrl.searchParams.get("mode") === "production";
const CACHE_VERSION = `${BUILD_ID}-${IS_PRODUCTION ? "prod" : "dev"}`;
const SHELL_CACHE = `ss-shell-${CACHE_VERSION}`;
const ASSETS_CACHE = `ss-assets-${CACHE_VERSION}`;
const APP_CACHE_PREFIXES = ["ss-shell-", "ss-assets-", "ss-pages-"];

const OFFLINE_URL = "/offline";
const PRECACHE = [
  OFFLINE_URL,
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-32.png",
];

function isAppCache(name) {
  return APP_CACHE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  const offlineResponse = await fetch(OFFLINE_URL, { cache: "reload" });
  if (!offlineResponse.ok) {
    throw new Error("Unable to install the offline shell.");
  }
  const html = IS_PRODUCTION ? await offlineResponse.clone().text() : "";
  await cache.put(OFFLINE_URL, offlineResponse);

  if (IS_PRODUCTION) {
    const paths = [...html.matchAll(/(?:src|href)=["']([^"']*\/_next\/static\/[^"']+)["']/g)]
      .map((match) => match[1])
      .map((rawPath) => new URL(rawPath, self.location.origin))
      .filter((asset) => asset.origin === self.location.origin && asset.pathname.startsWith("/_next/static/"));
    const assets = await caches.open(ASSETS_CACHE);
    await Promise.all(paths.map(async (asset) => {
      try {
        const response = await fetch(asset, { cache: "reload" });
        if (response.ok) await assets.put(asset, response);
      } catch {
        // Missing optional preloads do not prevent the app from installing.
      }
    }));
  }

  await Promise.all(
    PRECACHE.filter((url) => url !== OFFLINE_URL).map(async (url) => {
      try {
        const response = await fetch(url, { cache: "reload" });
        if (response.ok) await cache.put(url, response);
      } catch {
        // App icons are optional for offline navigation.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => isAppCache(key) && key !== SHELL_CACHE && key !== ASSETS_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;

  if (type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (type === "CLEAR_DATA") {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(keys.filter(isAppCache).map((key) => caches.delete(key))),
        )
        .then(() => precacheShell())
        .finally(() => {
          if (event.ports && event.ports[0]) event.ports[0].postMessage({ ok: true });
        }),
    );
  }
});

async function notifyStaleAsset() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) client.postMessage({ type: "STALE_DEPLOYMENT_ASSET" });
}

async function fetchImmutableAsset(request) {
  const cache = await caches.open(ASSETS_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.status === 404 || response.status === 410) {
    await caches.delete(ASSETS_CACHE);
    await notifyStaleAsset();
    return response;
  }
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function fetchDocument(request) {
  try {
    // No service-worker or browser HTTP cache for documents, including
    // authenticated HTML and the RSC data carried by navigations.
    return await fetch(request, { cache: "no-store" });
  } catch {
    const shell = await caches.open(SHELL_CACHE);
    return (await shell.match(OFFLINE_URL)) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/sw.js" ||
    url.pathname === "/manifest.webmanifest" ||
    request.headers.has("RSC") ||
    url.searchParams.has("_rsc")
  ) {
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    if (IS_PRODUCTION) event.respondWith(fetchImmutableAsset(request));
    return;
  }

  // Next route responses, image optimization, and dev/Turbopack modules are
  // dynamic. Let the browser retrieve the current deployment every time.
  if (url.pathname.startsWith("/_next/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetchDocument(request));
  }
});

function safeNotificationLink(raw) {
  if (typeof raw !== "string") return "/notifications";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/notifications";
  }
  if (/[\u0000-\u001f\u007f\s]/.test(raw) || raw.length > 200) return "/notifications";
  return raw;
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const notification = payload.notification || {};
  const data = payload.data || {};
  const title = typeof notification.title === "string" && notification.title ? notification.title : "New notification";
  const body = typeof notification.body === "string" && notification.body ? notification.body : "You have an update in the app.";
  const url = safeNotificationLink(data.url);
  const tag = typeof data.kind === "string" ? `ss-${data.kind.slice(0, 32)}` : "ss-push";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: false,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = safeNotificationLink(event.notification.data && event.notification.data.url);

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (new URL(client.url).origin === self.location.origin) {
            client.focus();
            if ("navigate" in client) return client.navigate(target);
            return undefined;
          }
        }
        return self.clients.openWindow(target);
      }),
  );
});
