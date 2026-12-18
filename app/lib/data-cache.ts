"use client";

/**
 * Shared client data cache.
 *
 * Reads are scoped by tenant + user + permission fingerprint. A fresh memory
 * or IndexedDB entry renders instantly (including offline); stale entries use
 * stale-while-revalidate. Concurrent callers for the same key share one
 * request, and mounted hooks revalidate on focus, reconnect, and invalidation.
 *
 * Persistence is skipped unless both a tenant and a user are known, so an
 * unresolved church can never mix rows between churches.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { getStoredUser } from "./api";
import {
  buildCacheKey,
  cachePolicyFor,
  createCacheEntry,
  deleteMemoryEntries,
  isEntryFresh,
  isEntryRetained,
  matchesInvalidation,
  readMemoryEntry,
  resolveCacheScope,
  stableStringify,
  ttlForType,
  writeMemoryEntry,
  type CacheEntry,
  type CacheInvalidation,
  type CacheScope,
} from "./data-cache-core";
import {
  clearQueryCache,
  deleteCachedQueryEntriesByScope,
  getCachedQueryEntry,
  purgeExpiredQueryEntries,
  putCachedQueryEntry,
  QUERY_CACHE_SCHEMA_VERSION,
  type PersistedQueryEntry,
} from "./offline-db";
import { getTenantSlugSync, resolveTenantSlug } from "./tenant-scope";

export interface UseCachedQueryOptions<T> {
  /** Logical data type; also selects the TTL policy. */
  type: string;
  /** Query parameters that are part of the cache key. */
  params?: unknown;
  fetcher: (signal: AbortSignal) => Promise<T>;
  /** Invalidation tags, e.g. `["children"]`. */
  tags?: string[];
  ttlMs?: number;
  enabled?: boolean;
  persist?: boolean;
  /** Optional projection used only for IndexedDB, to avoid persisting fields the page does not need offline. */
  serializeForCache?: (data: T) => unknown;
  revalidateOnFocus?: boolean;
}

export interface CachedQueryResult<T> {
  data: T | undefined;
  error: string | null;
  /** True only while there is no data to render yet. */
  loading: boolean;
  /** True while revalidating data that is already on screen. */
  refreshing: boolean;
  fromCache: boolean;
  /** Cached data is expired, or the last network refresh failed. */
  stale: boolean;
  updatedAt: number | null;
  refetch: () => void;
}

interface QueryState<T> {
  key: string | null;
  data: T | undefined;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  fromCache: boolean;
  stale: boolean;
  updatedAt: number | null;
}

interface InflightEntry {
  controller: AbortController;
  promise: Promise<unknown>;
  refs: number;
}

const inflight = new Map<string, InflightEntry>();
const invalidationListeners = new Set<(invalidation: CacheInvalidation) => void>();
const FOCUS_REVALIDATE_AFTER_MS = 30_000;
const IDB_OPERATION_TIMEOUT_MS = 3_000;
const REQUEST_TIMEOUT_MS = 15_000;

let purgeStarted = false;

function ensureExpiredPurged(): void {
  if (purgeStarted || typeof indexedDB === "undefined") return;
  purgeStarted = true;
  void purgeExpiredQueryEntries().catch(() => undefined);
}

function readScope(): CacheScope {
  return resolveCacheScope(getStoredUser(), getTenantSlugSync());
}

function sameScope(a: CacheScope, b: CacheScope): boolean {
  return (
    a.tenantId === b.tenantId &&
    a.userId === b.userId &&
    a.identity === b.identity
  );
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function isBrowserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withIdbTimeout<T>(operation: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error("IndexedDB operation timed out")),
          IDB_OPERATION_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Share one network request per key. `release()` is reference-counted so a
 * navigation aborts the request only when no other consumer needs it.
 */
function acquire<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
): { promise: Promise<T>; release: () => void } {
  let entry = inflight.get(key);
  if (!entry) {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const created: InflightEntry = {
      controller,
      refs: 0,
      promise: Promise.resolve(),
    };
    const timeout = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error("Request timed out"));
      }, REQUEST_TIMEOUT_MS);
    });
    created.promise = Promise.race([
      Promise.resolve().then(() => fetcher(controller.signal)),
      timeout,
    ]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
      if (inflight.get(key) === created) inflight.delete(key);
    });
    entry = created;
    inflight.set(key, entry);
  }

  entry.refs += 1;
  let released = false;

  return {
    promise: entry.promise as Promise<T>,
    release: () => {
      if (released) return;
      released = true;
      entry!.refs -= 1;
      if (entry!.refs <= 0) {
        if (inflight.get(key) === entry) inflight.delete(key);
        entry!.controller.abort();
      }
    },
  };
}

async function readPersistedEntry<T>(
  key: string,
  scope: CacheScope,
): Promise<CacheEntry<T> | undefined> {
  if (!scope.tenantId || !scope.userId) return undefined;
  const row = await withIdbTimeout(getCachedQueryEntry(key));
  if (!row) return undefined;
  // Defensive check in addition to the key itself.
  if (
    row.tenantId !== scope.tenantId ||
    row.userId !== scope.userId ||
    row.schemaVersion !== QUERY_CACHE_SCHEMA_VERSION ||
    !Number.isFinite(row.purgeAfter) ||
    row.purgeAfter <= Date.now()
  ) {
    return undefined;
  }
  return {
    key: row.key,
    tenantId: row.tenantId,
    userId: row.userId,
    type: row.type,
    tags: Array.isArray(row.tags) ? row.tags : [],
    data: row.data as T,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
    purgeAfter: row.purgeAfter,
  };
}

function toPersistedEntry(
  entry: CacheEntry,
  scope: CacheScope,
  data: unknown = entry.data,
): PersistedQueryEntry | null {
  if (!scope.tenantId || !scope.userId) return null;
  return {
    key: entry.key,
    tenantId: scope.tenantId,
    userId: scope.userId,
    schemaVersion: QUERY_CACHE_SCHEMA_VERSION,
    type: entry.type,
    tags: entry.tags,
    data,
    updatedAt: entry.updatedAt,
    expiresAt: entry.expiresAt,
    purgeAfter: entry.purgeAfter,
  };
}

async function persistEntry(
  entry: CacheEntry,
  scope: CacheScope,
  data: unknown = entry.data,
): Promise<void> {
  const row = toPersistedEntry(entry, scope, data);
  if (!row) return;
  try {
    await withIdbTimeout(putCachedQueryEntry(row));
  } catch (error) {
    // The API result remains usable if browser storage is unavailable or full.
    console.warn("[data-cache] IndexedDB snapshot write failed", error);
  }
}

export function useCachedQuery<T>(options: UseCachedQueryOptions<T>): CachedQueryResult<T> {
  const {
    type,
    params,
    tags,
    ttlMs,
    enabled = true,
    persist = true,
    serializeForCache,
    revalidateOnFocus = true,
  } = options;

  const tagsKey = stableStringify(tags ?? []);
  const fetcherRef = useRef(options.fetcher);
  useEffect(() => {
    fetcherRef.current = options.fetcher;
  });

  const [scope, setScope] = useState<CacheScope>(() => readScope());
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<QueryState<T>>({
    key: null,
    data: undefined,
    error: null,
    loading: enabled,
    refreshing: false,
    fromCache: false,
    stale: false,
    updatedAt: null,
  });

  const stateKeyRef = useRef<string | null>(null);
  const lastFetchRef = useRef(0);

  // Resolve a tenant when the profile/session hint is unavailable (cold start).
  useEffect(() => {
    let active = true;
    ensureExpiredPurged();
    const sync = readScope();

    if (sync.tenantId) return () => {
      active = false;
    };

    void resolveTenantSlug().then((slug) => {
      if (!active || !slug) return;
      const next = resolveCacheScope(getStoredUser(), slug);
      setScope((previous) => (sameScope(previous, next) ? previous : next));
    });

    return () => {
      active = false;
    };
  }, []);

  // Pick up login/logout/user switches made in another tab.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncScope = () => {
      const next = readScope();
      setScope((previous) => (sameScope(previous, next) ? previous : next));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "ss_user" && event.key !== "ss_cache_tenant") return;
      syncScope();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("ss:identity-change", syncScope);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("ss:identity-change", syncScope);
    };
  }, []);

  const key = buildCacheKey({ type, params, scope });

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let release: (() => void) | null = null;

    if (stateKeyRef.current !== key) {
      stateKeyRef.current = key;
      setState({
        key,
        data: undefined,
        error: null,
        loading: true,
        refreshing: false,
        fromCache: false,
        stale: false,
        updatedAt: null,
      });
    }

    const applyNetworkSuccess = async (data: T) => {
      const entry = createCacheEntry<T>({
        type,
        params,
        tags: JSON.parse(tagsKey) as string[],
        data,
        scope,
        ttlMs,
        now: Date.now(),
      });
      writeMemoryEntry(entry);
      if (persist && cachePolicyFor(type).persist) {
        let cachedData: unknown = data;
        try {
          if (serializeForCache) cachedData = serializeForCache(data);
        } catch {
          cachedData = undefined;
        }
        if (cachedData !== undefined) await persistEntry(entry, scope, cachedData);
      }
      if (cancelled) return;
      lastFetchRef.current = Date.now();
      setState({
        key,
        data,
        error: null,
        loading: false,
        refreshing: false,
        fromCache: false,
        stale: false,
        updatedAt: entry.updatedAt,
      });
    };

    const applyNetworkFailure = (error: unknown) => {
      setState((previous) => {
        const hasData = previous.key === key && previous.data !== undefined;
        return {
          ...previous,
          key,
          loading: false,
          refreshing: false,
          fromCache: hasData,
          stale: hasData,
          error: hasData ? null : errorMessage(error),
        };
      });
    };

    const fetchFromNetwork = async () => {
      const shared = acquire<T>(key, (signal) => fetcherRef.current(signal));
      release = shared.release;
      if (cancelled) {
        shared.release();
        return;
      }
      try {
        const data = await shared.promise;
        if (cancelled) return;
        await applyNetworkSuccess(data);
      } catch (error) {
        if (cancelled || isAbortError(error)) return;
        applyNetworkFailure(error);
      } finally {
        shared.release();
      }
    };

    const run = async () => {
      const now = Date.now();
      let cached = readMemoryEntry<T>(key);
      if (cached && cached.purgeAfter <= now) cached = undefined;
      if (!cached) {
        try {
          cached = await readPersistedEntry<T>(key, scope);
        } catch {
          // IndexedDB is an optional persistence tier; it must not block an API read.
          cached = undefined;
        }
      }

      if (cancelled) return;

      if (cached) {
        // A persisted row is promoted into the memory tier.
        if (!readMemoryEntry<T>(key)) writeMemoryEntry(cached);
        const fresh = isEntryFresh(cached, now);
        const online = isBrowserOnline();
        setState({
          key,
          data: cached.data,
          error: null,
          loading: false,
          refreshing: online,
          fromCache: true,
          stale: !fresh,
          updatedAt: cached.updatedAt,
        });
        if (!online) {
          lastFetchRef.current = cached.updatedAt;
          return;
        }
      } else {
        setState((previous) =>
          previous.key === key && previous.data !== undefined
            ? {
                ...previous,
                loading: false,
                refreshing: true,
                stale: false,
                error: null,
              }
            : {
                key,
                data: undefined,
                error: null,
                loading: true,
                refreshing: false,
                fromCache: false,
                stale: false,
                updatedAt: null,
              },
        );
      }

      if (!isBrowserOnline()) {
        setState((previous) => ({
          ...previous,
          key,
          loading: false,
          refreshing: false,
          error: null,
        }));
        return;
      }

      await fetchFromNetwork();
    };

    void run();

    return () => {
      cancelled = true;
      release?.();
    };
    // `key` captures type, params, tenant, user, and permission fingerprint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, revision, persist, tagsKey, ttlMs, serializeForCache]);

  // Revalidate when the tab becomes visible again or the network returns.
  useEffect(() => {
    if (!enabled || !revalidateOnFocus) return;
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      if (Date.now() - lastFetchRef.current < FOCUS_REVALIDATE_AFTER_MS) return;
      setRevision((value) => value + 1);
    };
    const onOnline = () => setRevision((value) => value + 1);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, revalidateOnFocus]);

  // Refetch mounted queries whose type/tags were invalidated.
  useEffect(() => {
    const listener = (invalidation: CacheInvalidation) => {
      const matches = matchesInvalidation(
        {
          type,
          tags: JSON.parse(tagsKey) as string[],
          tenantId: scope.tenantId,
          userId: scope.userId,
        },
        invalidation,
      );
      if (matches) setRevision((value) => value + 1);
    };
    invalidationListeners.add(listener);
    return () => {
      invalidationListeners.delete(listener);
    };
  }, [type, tagsKey, scope.tenantId, scope.userId]);

  const refetch = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  // Effects run after render. Do not expose the previous query's result during
  // the render where its user, tenant, permissions, or parameters just changed.
  const stateMatchesKey = state.key === key;
  const immediateMemoryEntry = enabled ? readMemoryEntry<T>(key) : undefined;
  const visibleState =
    stateMatchesKey && state.data !== undefined
      ? state
      : immediateMemoryEntry && isEntryRetained(immediateMemoryEntry)
        ? {
            key,
            data: immediateMemoryEntry.data,
            error: null,
            loading: false,
            refreshing: isBrowserOnline(),
            fromCache: true,
            stale: !isEntryFresh(immediateMemoryEntry),
            updatedAt: immediateMemoryEntry.updatedAt,
          }
        : null;

  return {
    data: visibleState?.data,
    error: visibleState?.error ?? null,
    loading: enabled ? !visibleState || visibleState.loading : false,
    refreshing: enabled && (visibleState?.refreshing ?? false),
    fromCache: visibleState?.fromCache ?? false,
    stale: visibleState?.stale ?? false,
    updatedAt: visibleState?.updatedAt ?? null,
    refetch,
  };
}

/**
 * Drop cached reads for the current tenant/user. Types support a trailing `*`
 * wildcard; tags match any of the supplied values. An empty invalidation does
 * nothing, and a full wipe must opt in with `all: true`.
 */
export async function invalidateDataCache(
  invalidation: CacheInvalidation,
): Promise<void> {
  const scope = readScope();
  const scoped: CacheInvalidation = {
    ...invalidation,
    tenantId:
      invalidation.tenantId !== undefined ? invalidation.tenantId : scope.tenantId,
    userId: invalidation.userId !== undefined ? invalidation.userId : scope.userId,
  };

  deleteMemoryEntries(scoped);
  for (const listener of [...invalidationListeners]) listener(scoped);

  if (!scoped.all && !scoped.types?.length && !scoped.tags?.length) return;

  await deleteCachedQueryEntriesByScope({
    tenantId: scoped.tenantId ?? undefined,
    userId: scoped.userId ?? undefined,
    types: scoped.types,
    tags: scoped.tags,
    all: scoped.all,
  }).catch(() => 0);
}

/** Warm a query in the background (for pagination and hover prefetching). */
export async function prefetchCachedQuery<T>(options: {
  type: string;
  params?: unknown;
  fetcher: (signal: AbortSignal) => Promise<T>;
  tags?: string[];
  ttlMs?: number;
  persist?: boolean;
  serializeForCache?: (data: T) => unknown;
}): Promise<void> {
  if (!isBrowserOnline()) return;
  const baseScope = readScope();
  if (!baseScope.userId) return;

  let scope = baseScope;
  if (!scope.tenantId) {
    const slug = await resolveTenantSlug();
    if (!slug) return;
    scope = resolveCacheScope(getStoredUser(), slug);
  }

  const key = buildCacheKey({
    type: options.type,
    params: options.params,
    scope,
  });
  let cached = readMemoryEntry<T>(key);
  if (!cached || cached.purgeAfter <= Date.now()) {
    try {
      cached = await readPersistedEntry<T>(key, scope);
    } catch {
      cached = undefined;
    }
  }
  if (cached && isEntryFresh(cached)) return;

  const shared = acquire<T>(key, options.fetcher);
  try {
    const data = await shared.promise;
    const entry = createCacheEntry<T>({
      type: options.type,
      params: options.params,
      tags: options.tags,
      data,
      scope,
      ttlMs: options.ttlMs ?? ttlForType(options.type),
    });
    writeMemoryEntry(entry);
    if (options.persist !== false && cachePolicyFor(options.type).persist) {
      const cachedData = options.serializeForCache
        ? options.serializeForCache(data)
        : data;
      await persistEntry(entry, scope, cachedData);
    }
  } catch {
    // Prefetch is best-effort; the next hook mount retries.
  } finally {
    shared.release();
  }
}

/** Clear the in-process tier and the persisted query cache. */
export async function clearDataCache(): Promise<void> {
  for (const listener of [...invalidationListeners]) listener({ all: true });
  deleteMemoryEntries({ all: true });
  await clearQueryCache().catch(() => undefined);
}
