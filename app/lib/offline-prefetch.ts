"use client";

/**
 * Priority background prefetcher + persistent storage manager.
 *
 * After login or a successful sync, warms the scoped IndexedDB cache with
 * lightweight, permission-filtered data (NO base64 images) in priority order:
 *   1. Classes directory
 *   2. Children list (minimal offline projection)
 *   3. Servants directory
 *   4. Open follow-ups
 *   5. Latest news
 *   6. Notifications
 *   7. Recent attendance sessions
 *
 * Respects `navigator.connection.saveData`, slow networks (`slow-2g`/`2g`),
 * and schedules work via `requestIdleCallback` so UI interaction stays smooth.
 */

import {
  getChildren,
  getClasses,
  getFollowUps,
  getNews,
  getNotifications,
  getServants,
  getStoredUser,
} from "./api";
import { prefetchCachedQuery } from "./data-cache";

const LAST_PREFETCH_KEY = "ss_last_prefetch_at";
const LAST_ACTIVE_KEY = "ss_offline_last_active_at";
const PREFETCH_INTERVAL_MS = 15 * 60_000;
export const OFFLINE_INACTIVITY_PURGE_MS = 30 * 24 * 60 * 60_000; // 30 days

export interface StorageStatus {
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  nearLimit: boolean;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
  try {
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function checkStorageEstimate(): Promise<StorageStatus | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const estimate = await navigator.storage.estimate();
    const usageBytes = estimate.usage ?? 0;
    const quotaBytes = estimate.quota ?? 0;
    const percentUsed = quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 100)) : 0;
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted().catch(() => false) : false;
    return {
      persisted,
      usageBytes,
      quotaBytes,
      percentUsed,
      nearLimit: percentUsed >= 80,
    };
  } catch {
    return null;
  }
}

/**
 * Record active usage timestamp and auto-purge local offline data if the device
 * stayed inactive beyond the retention threshold (default: 30 days).
 */
export async function touchAndCheckInactivityPurge(maxInactiveMs = OFFLINE_INACTIVITY_PURGE_MS): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const now = Date.now();
  try {
    const raw = localStorage.getItem(LAST_ACTIVE_KEY);
    localStorage.setItem(LAST_ACTIVE_KEY, String(now));
    if (raw) {
      const last = Number(raw);
      if (Number.isFinite(last) && now - last > maxInactiveMs) {
        const { clearOfflineData } = await import("./offline-db");
        const { clearOfflineEncryptionKeys } = await import("./offline-crypto");
        const { clearOutbox } = await import("./offline-outbox");
        await Promise.allSettled([
          clearOfflineData(),
          clearOfflineEncryptionKeys(),
          clearOutbox(),
        ]);
        return true;
      }
    }
  } catch {
    // Ignore blocked storage.
  }
  return false;
}

function shouldSkipPrefetch(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return true;
  if (!navigator.onLine) return true;
  if (!getStoredUser()?.id) return true;

  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (conn?.saveData) return true;
  if (conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") return true;

  try {
    const last = Number(localStorage.getItem(LAST_PREFETCH_KEY) || "0");
    if (Number.isFinite(last) && Date.now() - last < PREFETCH_INTERVAL_MS) return true;
  } catch {
    // Proceed without throttle check.
  }
  return false;
}

function runWhenIdle(task: () => void): void {
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === "function") {
    win.requestIdleCallback(task, { timeout: 5_000 });
  } else {
    window.setTimeout(task, 1_200);
  }
}

let prefetchRunning = false;

export function scheduleBackgroundPrefetch(options: { force?: boolean } = {}): void {
  if (prefetchRunning) return;
  if (!options.force && shouldSkipPrefetch()) return;
  if (typeof window === "undefined") return;

  runWhenIdle(() => {
    void runBackgroundPrefetch(options).catch(() => undefined);
  });
}

export async function runBackgroundPrefetch(options: { force?: boolean } = {}): Promise<void> {
  if (prefetchRunning) return;
  if (!options.force && shouldSkipPrefetch()) return;
  if (!navigator.onLine || !getStoredUser()?.id) return;

  prefetchRunning = true;
  try {
    await requestPersistentStorage();

    // Priority 1: Classes directory
    await prefetchCachedQuery({
      type: "classes",
      params: { includeInactive: false },
      tags: ["classes"],
      fetcher: () => getClasses(),
    });

    if (!navigator.onLine || !getStoredUser()?.id) return;

    // Priority 2: Children list (minimal offline projection — no notes/address/parentName)
    await prefetchCachedQuery({
      type: "children",
      params: { page: 1, limit: 100 },
      tags: ["children"],
      fetcher: () => getChildren({ page: 1, limit: 100 }),
      serializeForCache: (res) => ({
        total: res.total,
        data: (res.data ?? []).map((child) => ({
          id: child.id,
          name: child.name,
          classId: child.classId ?? null,
          class: child.class ?? null,
          assignedServantId: child.assignedServantId ?? null,
          assignedServant: child.assignedServant ?? null,
          gender: child.gender,
          birthDate: child.birthDate,
          hasAvatar: child.hasAvatar ?? Boolean(child.avatar),
          avatar: child.avatar && !child.avatar.startsWith("data:") ? child.avatar : null,
        })),
      }),
    });

    if (!navigator.onLine || !getStoredUser()?.id) return;

    // Priority 3: Servants directory (no base64 images)
    await prefetchCachedQuery({
      type: "servants",
      params: { search: "", classId: "" },
      tags: ["servants"],
      fetcher: (signal) => getServants(undefined, undefined, signal),
    });

    if (!navigator.onLine || !getStoredUser()?.id) return;

    // Priority 4: Open follow-ups
    await prefetchCachedQuery({
      type: "followUps",
      params: { status: "open", page: 1, limit: 50 },
      tags: ["followUps"],
      fetcher: () => getFollowUps({ status: "open", page: 1, limit: 50 }),
    });

    if (!navigator.onLine || !getStoredUser()?.id) return;

    // Priority 5: Latest news
    await prefetchCachedQuery({
      type: "news",
      params: { page: 1, limit: 20 },
      tags: ["news"],
      fetcher: (signal) => getNews(undefined, 1, 20, signal),
    });

    if (!navigator.onLine || !getStoredUser()?.id) return;

    // Priority 6: Notifications
    await prefetchCachedQuery({
      type: "notifications",
      params: { limit: 30 },
      tags: ["notifications"],
      fetcher: () => getNotifications({ limit: 30 }),
    });

    try {
      localStorage.setItem(LAST_PREFETCH_KEY, String(Date.now()));
    } catch {
      // Ignore blocked storage.
    }
  } finally {
    prefetchRunning = false;
  }
}
