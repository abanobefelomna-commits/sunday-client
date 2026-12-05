/**
 * Tenant scope for client-side caching.
 *
 * Cached data is only ever reused for the same account *and* the same church.
 * The slug is the stable tenant identifier available to the browser:
 *
 *   1. `ss_user.church.slug` — written from the login/refresh response.
 *   2. `ss_cache_tenant` — last resolved tenant, used when the profile is not
 *      readable yet (for example a cold offline start).
 *   3. `ss_church_slug` — the auth-screen selection stored in sessionStorage.
 *   4. `GET /api/public/church-context` — public slug/name for this browser when
 *      the httpOnly tenant cookie identifies a church but no client hint exists.
 *
 * Only the public slug is stored; no user data, permissions, or credentials are
 * added to localStorage here.
 */

import {
  normalizeChurchSlug,
  readStoredChurchSlug,
} from "./church-context";

const TENANT_STORAGE_KEY = "ss_cache_tenant";
const USER_STORAGE_KEY = "ss_user";

interface StoredUserShape {
  church?: { slug?: string | null } | null;
}

function localStorageSafe(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Last tenant slug persisted for caching (not a credential). */
export function readStoredTenantSlug(): string | null {
  const store = localStorageSafe();
  if (!store) return null;
  try {
    return normalizeChurchSlug(store.getItem(TENANT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function readUserChurchSlug(): string | null {
  const store = localStorageSafe();
  if (!store) return null;
  try {
    const raw = store.getItem(USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredUserShape;
    return normalizeChurchSlug(parsed?.church?.slug);
  } catch {
    return null;
  }
}

function persistTenantSlug(slug: string): void {
  const store = localStorageSafe();
  if (!store) return;
  try {
    store.setItem(TENANT_STORAGE_KEY, slug);
  } catch {
    // Storage can be blocked; caching then simply stays memory-only.
  }
}

/**
 * Synchronous best-effort scope for the current render. Prefers the church on
 * the signed-in profile so a stale fallback can never override it.
 */
export function getTenantSlugSync(): string | null {
  return readUserChurchSlug() ?? readStoredTenantSlug() ?? readStoredChurchSlug();
}

/**
 * Adopt a resolved tenant. When it differs from the previously persisted
 * tenant, every IndexedDB store is cleared before the new scope is written so
 * one church's cached rows can never be read under another church.
 */
export async function adoptTenantSlug(
  value: string | null | undefined,
): Promise<string | null> {
  const slug = normalizeChurchSlug(value);
  if (!slug) return null;

  const previous = readStoredTenantSlug();
  if (previous && previous !== slug) {
    try {
      const { clearOfflineData } = await import("./offline-db");
      await clearOfflineData();
    } catch {
      // A blocked IndexedDB must not prevent login. Tenant-scoped keys already
      // make the old rows unreachable; this is best-effort cleanup.
    }
  }

  persistTenantSlug(slug);
  return slug;
}

/** Remove the persisted cache tenant on logout. */
export function clearTenantScope(): void {
  const store = localStorageSafe();
  if (!store) return;
  try {
    store.removeItem(TENANT_STORAGE_KEY);
  } catch {
    // Ignore blocked storage.
  }
}

let resolving: Promise<string | null> | null = null;

/**
 * Resolve the tenant slug, falling back to the public church context only when
 * no client hint exists. Concurrent callers share one request.
 */
export function resolveTenantSlug(): Promise<string | null> {
  const sync = getTenantSlugSync();
  if (sync) {
    // Reconcile the persisted fallback with the authoritative profile.
    void adoptTenantSlug(sync);
    return Promise.resolve(sync);
  }

  if (resolving) return resolving;

  resolving = (async () => {
    try {
      const res = await fetch("/api/public/church-context", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (res.ok) {
        const body = (await res.json()) as {
          church?: { slug?: string | null } | null;
        };
        const slug = normalizeChurchSlug(body?.church?.slug);
        if (slug) {
          await adoptTenantSlug(slug);
          return slug;
        }
      }
    } catch {
      // Offline or public context unavailable: fall through to the session hint.
    }
    return readStoredChurchSlug();
  })().finally(() => {
    resolving = null;
  });

  return resolving;
}

/** Test-only reset so unit tests can exercise resolution branches. */
export function __resetTenantScopeForTests(): void {
  resolving = null;
}
