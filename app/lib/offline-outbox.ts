"use client";

/**
 * Generalized offline outbox queue with client-generated UUID v4 idempotency
 * keys (`clientId`), AES-GCM payload encryption at rest, conflict resolution
 * rules, and Background Sync registration fallback.
 *
 * Supported mutation types:
 *  - `note`       (child care notes)
 *  - `follow_up`  (follow-up creation / status updates)
 *  - `visitation` (visitation bookings)
 *
 * Attendance mutations continue to live in `attendance_queue` (handled by
 * `sync-engine.ts` + `/api/attendance/sync`) for full backwards compatibility
 * with existing tests and UI flows.
 */

import { decryptPayload, encryptPayload } from "./offline-crypto";

export type OutboxEntityType = "note" | "follow_up" | "visitation";
export type OutboxSyncState = "pending" | "syncing" | "synced" | "failed" | "conflict";

export interface OutboxItem {
  /** Stable client-generated UUID v4 — idempotency key sent as `Idempotency-Key` / `clientId`. */
  clientId: string;
  userId: string;
  tenantId: string;
  entityType: OutboxEntityType;
  method: "POST" | "PATCH";
  endpoint: string;
  /** Payload encrypted at rest in IndexedDB using AES-GCM. */
  payload: unknown;
  /** Logical conflict key (e.g. `follow_up:<id>`). Latest queuedAt wins locally. */
  conflictKey?: string;
  createdAt: number;
  updatedAt: number;
  syncState: OutboxSyncState;
  attempts: number;
  lastError?: string;
}

const OUTBOX_DB_NAME = "sunday-school-outbox";
const OUTBOX_STORE = "outbox";
const OUTBOX_VERSION = 1;

let _outboxDb: IDBDatabase | null = null;

function openOutboxDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (_outboxDb) return Promise.resolve(_outboxDb);
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(OUTBOX_DB_NAME, OUTBOX_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const store = db.createObjectStore(OUTBOX_STORE, { keyPath: "clientId" });
        store.createIndex("userId", "userId");
        store.createIndex("tenantId_userId", ["tenantId", "userId"]);
        store.createIndex("syncState", "syncState");
      }
    };
    req.onsuccess = () => {
      _outboxDb = req.result;
      _outboxDb.onversionchange = () => {
        _outboxDb?.close();
        _outboxDb = null;
      };
      resolve(_outboxDb);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Outbox DB blocked"));
  });
}

function generateUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Pure conflict resolver for two operations targeting the same logical entity.
 * Last-write-wins based on `updatedAt`, preserving the newer clientId on ties.
 */
export function resolveOutboxConflict<T extends { clientId: string; updatedAt: number }>(
  existing: T,
  incoming: T,
): T {
  if (incoming.updatedAt >= existing.updatedAt) return incoming;
  return existing;
}

/**
 * Deduplicate a list of outbox operations by `conflictKey` (last-write-wins)
 * while preserving unique `clientId` items that have no conflictKey.
 */
export function deduplicateOutbox<
  T extends { clientId: string; updatedAt: number; conflictKey?: string },
>(items: T[]): T[] {
  const result: T[] = [];
  const byConflict = new Map<string, number>();

  for (const item of items) {
    if (!item.conflictKey) {
      result.push(item);
      continue;
    }
    const idx = byConflict.get(item.conflictKey);
    if (idx === undefined) {
      byConflict.set(item.conflictKey, result.length);
      result.push(item);
    } else {
      result[idx] = resolveOutboxConflict(result[idx], item);
    }
  }
  return result;
}

/**
 * Queue a mutation for offline sync. Automatically encrypts the payload using
 * the per-(tenant,user) AES-GCM key and registers Background Sync when available.
 */
export async function enqueueOutboxItem(input: {
  clientId?: string;
  userId: string;
  tenantId: string;
  entityType: OutboxEntityType;
  method: "POST" | "PATCH";
  endpoint: string;
  payload: unknown;
  conflictKey?: string;
}): Promise<OutboxItem> {
  const now = Date.now();
  const scopeKey = `${input.tenantId}:${input.userId}`;
  const encryptedPayload = await encryptPayload(input.payload, scopeKey);
  const item: OutboxItem = {
    clientId: input.clientId || generateUuidV4(),
    userId: input.userId,
    tenantId: input.tenantId,
    entityType: input.entityType,
    method: input.method,
    endpoint: input.endpoint,
    payload: encryptedPayload,
    conflictKey: input.conflictKey,
    createdAt: now,
    updatedAt: now,
    syncState: "pending",
    attempts: 0,
  };

  const db = await openOutboxDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite");
    const store = tx.objectStore(OUTBOX_STORE);
    store.put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  void requestBackgroundSync();
  return { ...item, payload: input.payload };
}

export async function getOutboxItems(
  tenantId: string,
  userId: string,
): Promise<OutboxItem[]> {
  if (!tenantId || !userId) return [];
  const db = await openOutboxDb();
  const rows = await new Promise<OutboxItem[]>((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readonly");
    const req = tx.objectStore(OUTBOX_STORE).index("tenantId_userId").getAll([tenantId, userId]);
    req.onsuccess = () => resolve((req.result as OutboxItem[]) ?? []);
    req.onerror = () => reject(req.error);
  });

  const scopeKey = `${tenantId}:${userId}`;
  const decrypted: OutboxItem[] = [];
  for (const row of rows) {
    if (row.syncState === "synced") continue;
    const payload = await decryptPayload(row.payload, scopeKey);
    if (payload === undefined) continue;
    decrypted.push({ ...row, payload });
  }
  return decrypted.sort((a, b) => a.createdAt - b.createdAt);
}

export async function flushOutbox(
  tenantId: string,
  userId: string,
): Promise<{ synced: number; failed: number; conflicts: number }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { synced: 0, failed: 0, conflicts: 0 };
  }
  const rawItems = await getOutboxItems(tenantId, userId);
  const items = deduplicateOutbox(rawItems);
  let synced = 0;
  let failed = 0;
  let conflicts = 0;

  const db = await openOutboxDb();
  const updateState = async (clientId: string, patch: Partial<OutboxItem>) => {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, "readwrite");
      const store = tx.objectStore(OUTBOX_STORE);
      const getReq = store.get(clientId);
      getReq.onsuccess = () => {
        const current = getReq.result as OutboxItem | undefined;
        if (current) store.put({ ...current, ...patch, updatedAt: Date.now() });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  };
  const removeItem = async (clientId: string) => {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, "readwrite");
      tx.objectStore(OUTBOX_STORE).delete(clientId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  };

  for (const item of items) {
    try {
      const res = await fetch(item.endpoint, {
        method: item.method,
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": item.clientId,
          "X-Client-Operation-Id": item.clientId,
        },
        body: JSON.stringify({
          ...(typeof item.payload === "object" && item.payload !== null
            ? (item.payload as Record<string, unknown>)
            : {}),
          clientId: item.clientId,
        }),
      });
      if (res.ok || res.status === 200 || res.status === 201 || res.status === 204) {
        await removeItem(item.clientId);
        synced += 1;
      } else if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        await updateState(item.clientId, {
          syncState: "conflict",
          attempts: item.attempts + 1,
          lastError: body.message || "تعارض مع تعديل أحدث على الخادم",
        });
        conflicts += 1;
      } else {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        await updateState(item.clientId, {
          syncState: "failed",
          attempts: item.attempts + 1,
          lastError: body.message || `فشل الإرسال (${res.status})`,
        });
        failed += 1;
      }
    } catch {
      await updateState(item.clientId, {
        syncState: "pending",
        attempts: item.attempts + 1,
        lastError: "لا يوجد اتصال بالإنترنت",
      });
      failed += 1;
    }
  }

  return { synced, failed, conflicts };
}

export async function clearOutbox(tenantId?: string, userId?: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, "readwrite");
      const store = tx.objectStore(OUTBOX_STORE);
      if (!tenantId && !userId) {
        store.clear();
      } else {
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const row = cursor.value as OutboxItem;
          const matchesTenant = !tenantId || row.tenantId === tenantId;
          const matchesUser = !userId || row.userId === userId;
          if (matchesTenant && matchesUser) cursor.delete();
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore blocked IndexedDB.
  }
}

export async function requestBackgroundSync(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    };
    if (reg.sync) {
      await reg.sync.register("ss-outbox-sync");
    }
  } catch {
    // Fallback listeners (`online` + `visibilitychange`) handle sync automatically.
  }
}
