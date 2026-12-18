/* Sunday for Coptic Orthodox Churches service worker.
 *
 * Strategy:
 *  - Only immutable content-hashed production chunks (`/_next/static/*`), icons,
 *    the public `/offline` fallback, and the zero-PII `/app-shell` document are
 *    cached in shell/assets caches.
 *  - Authenticated server HTML and RSC payloads are NEVER cached.
 *  - When a protected route navigation fails due to no network, the SW serves
 *    the zero-PII `/app-shell` while preserving the original URL so the client
 *    renders strictly from local encrypted IndexedDB data.
 *  - Avatar/image thumbnails use a bounded private cache (max 20MB, oldest
 *    evicted first) that is completely wiped on logout / CLEAR_DATA.
 */

const scriptUrl = new URL(self.location.href);
const rawBuildId = scriptUrl.searchParams.get("build") || "legacy";
const BUILD_ID = rawBuildId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "legacy";
const IS_PRODUCTION = scriptUrl.searchParams.get("mode") === "production";
const CACHE_VERSION = `${BUILD_ID}-${IS_PRODUCTION ? "prod" : "dev"}`;
const SHELL_CACHE = `ss-shell-${CACHE_VERSION}`;
const ASSETS_CACHE = `ss-assets-${CACHE_VERSION}`;
const AVATAR_CACHE = `ss-avatars-${CACHE_VERSION}`;
const APP_CACHE_PREFIXES = ["ss-shell-", "ss-assets-", "ss-pages-", "ss-avatars-"];
const MAX_AVATAR_CACHE_BYTES = 20 * 1024 * 1024; // 20 MB cap
const MAX_AVATAR_ENTRIES = 250;

const OFFLINE_URL = "/offline";
const APP_SHELL_URL = "/app-shell";
const PRECACHE = [
  OFFLINE_URL,
  APP_SHELL_URL,
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-32.png",
];

const PROTECTED_SHELL_PREFIXES = [
  "/dashboard",
  "/children",
  "/attendance",
  "/servants",
  "/classes",
  "/class-problems",
  "/follow-ups",
  "/friday-prep",
  "/news",
  "/notifications",
  "/profile",
  "/promotion",
  "/analytics",
  "/activities",
  "/synaxarium",
  "/assistant",
  "/app",
];

function isAppCache(name) {
  return APP_CACHE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function isProtectedShellPath(pathname) {
  if (pathname === "/app-shell") return true;
  return PROTECTED_SHELL_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isMediaThumbnailRequest(url) {
  return /^\/api\/(?:servants|users|children)\/[^/]+\/avatar$|^\/api\/classes\/[^/]+\/image$/.test(
    url.pathname,
  );
}

async function cacheShellDocument(cache, assetsCache, targetUrl) {
  const response = await fetch(targetUrl, { cache: "reload" });
  if (!response.ok) return false;
  const html = IS_PRODUCTION ? await response.clone().text() : "";
  await cache.put(targetUrl, response);

  if (IS_PRODUCTION && html) {
    const paths = [...html.matchAll(/(?:src|href)=["']([^"']*\/_next\/static\/[^"']+)["']/g)]
      .map((match) => match[1])
      .map((rawPath) => new URL(rawPath, self.location.origin))
      .filter(
        (asset) =>
          asset.origin === self.location.origin &&
          asset.pathname.startsWith("/_next/static/"),
      );
    await Promise.all(
      paths.map(async (asset) => {
        try {
          if (await assetsCache.match(asset)) return;
          const res = await fetch(asset, { cache: "reload" });
          if (res.ok) await assetsCache.put(asset, res);
        } catch {
          // Optional preload failure must not block installation.
        }
      }),
    );
  }
  return true;
}

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  const assets = await caches.open(ASSETS_CACHE);

  const okOffline = await cacheShellDocument(cache, assets, OFFLINE_URL);
  if (!okOffline) {
    throw new Error("Unable to install the offline shell.");
  }

  // Zero-PII App Shell for opening protected views while offline.
  try {
    await cacheShellDocument(cache, assets, APP_SHELL_URL);
  } catch {
    // Do not break SW install if app-shell is temporarily unavailable.
  }

  await Promise.all(
    PRECACHE.filter((url) => url !== OFFLINE_URL && url !== APP_SHELL_URL).map(async (url) => {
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
            .filter(
              (key) =>
                isAppCache(key) &&
                key !== SHELL_CACHE &&
                key !== ASSETS_CACHE &&
                key !== AVATAR_CACHE,
            )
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

async function trimAvatarCache(cache) {
  try {
    const keys = await cache.keys();
    let totalBytes = 0;
    const sizes = [];
    for (const req of keys) {
      const res = await cache.match(req);
      const len = Number(res?.headers.get("content-length") || "0");
      const size = Number.isFinite(len) && len > 0 ? len : 20 * 1024;
      totalBytes += size;
      sizes.push({ req, size });
    }
    let idx = 0;
    while (
      (sizes.length - idx > MAX_AVATAR_ENTRIES || totalBytes > MAX_AVATAR_CACHE_BYTES) &&
      idx < sizes.length
    ) {
      await cache.delete(sizes[idx].req);
      totalBytes -= sizes[idx].size;
      idx += 1;
    }
  } catch {
    // Best-effort eviction.
  }
}

async function fetchMediaThumbnail(request) {
  const cache = await caches.open(AVATAR_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  try {
    const response = await fetch(request);
    if (response.ok && response.status === 200) {
      await cache.put(request, response.clone());
      void trimAvatarCache(cache);
    }
    return response;
  } catch {
    return Response.error();
  }
}

async function fetchDocument(request) {
  const url = new URL(request.url);
  try {
    // Never cache real authenticated HTML or RSC payloads.
    return await fetch(request, { cache: "no-store" });
  } catch {
    const shell = await caches.open(SHELL_CACHE);
    if (isProtectedShellPath(url.pathname)) {
      const appShell = await shell.match(APP_SHELL_URL);
      if (appShell) return appShell;
    }
    return (await shell.match(OFFLINE_URL)) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isMediaThumbnailRequest(url)) {
    event.respondWith(fetchMediaThumbnail(request));
    return;
  }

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

  if (url.pathname.startsWith("/_next/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetchDocument(request));
  }
});

// Background Sync API (Chrome/Android) with client-side fallback listeners.
self.addEventListener("sync", (event) => {
  if (event.tag === "ss-outbox-sync") {
    event.waitUntil(
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((clients) => {
          for (const client of clients) {
            client.postMessage({ type: "FLUSH_OUTBOX" });
          }
        }),
    );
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
  const title =
    typeof notification.title === "string" && notification.title
      ? notification.title
      : "New notification";
  const body =
    typeof notification.body === "string" && notification.body
      ? notification.body
      : "You have an update in the app.";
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
