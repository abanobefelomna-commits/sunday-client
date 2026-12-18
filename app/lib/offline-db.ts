import { cachePolicyFor, DEFAULT_CACHE_RETENTION_MS } from "./data-cache-core";
import {
  clearOfflineEncryptionKeys,
  decryptPayload,
  encryptPayload,
} from "./offline-crypto";

/**
 * Offline database layer — IndexedDB via a minimal typed wrapper (v2).
 *
 * Stores (all strictly scoped by `userId` for multi-user browser isolation):
 *  • `attendance_queue`  — attendance mutations waiting to be synced
 *  • `cached_classes`    — class list snapshot for offline display
 *  • `cached_children`   — children snapshot keyed by userId + id
 *  • `cached_attendance` — attendance map snapshot for (userId, classId, date, childId)
 *
 * Design rules:
 *  • No passwords, tokens, or admin credentials are stored here.
 *  • Only the minimum data needed for offline attendance recording is kept.
 *  • Every queue entry carries a stable `operationId` (UUID v4) so the server
 *    can detect and reject duplicate synchronisation attempts idempotently.
 *  • Every write awaits `tx.oncomplete` so reloads/logout never truncate writes.
 */

export type AttendanceStatus = "present" | "absent" | "late" | "excused";

export type SyncState = "pending" | "syncing" | "synced" | "failed";

export interface QueuedAttendanceOp {
  /** Stable client-generated UUID — used for server-side idempotency. */
  operationId: string;
  /** Authenticated user ID that created this operation (isolation boundary). */
  userId: string;
  /**
   * Tenant (church) slug that created this operation. Optional only for
   * backward compatibility with queues written before tenant scoping existed.
   */
  tenantId?: string;
  /** classId the record belongs to. */
  classId: string;
  /** ISO date string (YYYY-MM-DD). */
  date: string;
  /** childId that is being marked. */
  childId: string;
  /**
   * The status being recorded. `null` for a `clear` operation, which removes
   * the recorded status for that child/date.
   */
  status: AttendanceStatus | null;
  /** Offline mutation type. Missing on legacy rows, which are marks. */
  action?: "mark" | "clear";
  /** Client timestamp (ms since epoch) — used to order offline edits. */
  queuedAt: number;
  /** Current sync state. */
  syncState: SyncState;
  /** Number of sync attempts so far. */
  attempts: number;
  /** Whether a failed operation should be auto-retried on reconnect. */
  retryable?: boolean;
  /** Error message from the last failed attempt, if any. */
  lastError?: string;
}

export interface CachedClass {
  key?: string;
  userId?: string;
  tenantId?: string;
  schemaVersion: number;
  id: string;
  name: string;
  grade: string;
  academicYear: string;
  childrenCount?: number;
  cachedAt: number;
  updatedAt: number;
  expiresAt: number;
  purgeAfter: number;
}

export interface CachedChild {
  key?: string;
  userId?: string;
  tenantId?: string;
  schemaVersion: number;
  id: string;
  name: string;
  classId: string | null;
  className?: string;
  assignedServantName?: string;
  cachedAt: number;
  updatedAt: number;
  expiresAt: number;
  purgeAfter: number;
}

export interface CachedAttendanceEntry {
  /** Composite key: `${tenantId}:${userId}:${classId}:${date}:${childId}` */
  key: string;
  userId?: string;
  tenantId?: string;
  schemaVersion: number;
  classId: string;
  date: string;
  childId: string;
  status: AttendanceStatus;
  cachedAt: number;
  updatedAt: number;
  expiresAt: number;
  purgeAfter: number;
}

/**
 * Persisted query-cache entry. Mirrors `CacheEntry` in `data-cache-core.ts`
 * without importing the React layer into the IndexedDB module.
 */
export interface PersistedQueryEntry {
  key: string;
  tenantId: string;
  userId: string;
  /** Shape version for forward-safe reads from IndexedDB. */
  schemaVersion: number;
  type: string;
  tags: string[];
  data: unknown;
  updatedAt: number;
  /** Freshness deadline; expired entries remain available as stale fallback. */
  expiresAt: number;
  /** Hard local-retention deadline; this is separate from freshness. */
  purgeAfter: number;
}

export const QUERY_CACHE_SCHEMA_VERSION = 2;
const OFFLINE_ROW_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------------------
// DB bootstrap & schema migration
// ---------------------------------------------------------------------------

const DB_NAME = "sunday-school-offline";
const DB_VERSION = 4;
const ALL_STORES = [
  "attendance_queue",
  "cached_classes",
  "cached_children",
  "cached_attendance",
  "query_cache",
] as const;

let _db: IDBDatabase | null = null;
let _opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (_db) return Promise.resolve(_db);
  if (_opening) return _opening;

  _opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;

      // v1 -> v2 migration: recreate stores cleanly so unscoped pre-v2 data
      // cannot leak across user accounts.
      if (oldVersion > 0 && oldVersion < 2) {
        for (const name of ALL_STORES) {
          if (db.objectStoreNames.contains(name)) {
            db.deleteObjectStore(name);
          }
        }
      }

      if (!db.objectStoreNames.contains("attendance_queue")) {
        const store = db.createObjectStore("attendance_queue", {
          keyPath: "operationId",
        });
        store.createIndex("userId", "userId");
        store.createIndex("syncState", "syncState");
        store.createIndex("userId_syncState", ["userId", "syncState"]);
        store.createIndex("userId_date", ["userId", "date"]);
        store.createIndex("userId_class_date_child", [
          "userId",
          "classId",
          "date",
          "childId",
        ]);
      }

      if (!db.objectStoreNames.contains("cached_classes")) {
        const store = db.createObjectStore("cached_classes", { keyPath: "key" });
        store.createIndex("userId", "userId");
      }

      if (!db.objectStoreNames.contains("cached_children")) {
        const store = db.createObjectStore("cached_children", { keyPath: "key" });
        store.createIndex("userId", "userId");
        store.createIndex("userId_classId", ["userId", "classId"]);
      }

      if (!db.objectStoreNames.contains("cached_attendance")) {
        const store = db.createObjectStore("cached_attendance", {
          keyPath: "key",
        });
        store.createIndex("userId", "userId");
        store.createIndex("userId_date", ["userId", "date"]);
        store.createIndex("userId_classId_date", ["userId", "classId", "date"]);
      }

      if (!db.objectStoreNames.contains("query_cache")) {
        const store = db.createObjectStore("query_cache", { keyPath: "key" });
        store.createIndex("tenantId", "tenantId");
        store.createIndex("userId", "userId");
        store.createIndex("tenantId_userId", ["tenantId", "userId"]);
        store.createIndex("expiresAt", "expiresAt");
        store.createIndex("purgeAfter", "purgeAfter");
      }

      if (oldVersion < 4) {
        const queryStore = req.transaction?.objectStore("query_cache");
        if (queryStore && !queryStore.indexNames.contains("purgeAfter")) {
          queryStore.createIndex("purgeAfter", "purgeAfter");
        }
        if (queryStore) {
          const cursorRequest = queryStore.openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            const row = cursor.value as Partial<PersistedQueryEntry>;
            const updatedAt = Number.isFinite(row.updatedAt) ? Number(row.updatedAt) : Date.now();
            const retentionMs = row.type
              ? cachePolicyFor(row.type).retentionMs
              : DEFAULT_CACHE_RETENTION_MS;
            cursor.update({
              ...row,
              schemaVersion: QUERY_CACHE_SCHEMA_VERSION,
              updatedAt,
              expiresAt: Number.isFinite(row.expiresAt)
                ? Number(row.expiresAt)
                : updatedAt,
              purgeAfter: Number.isFinite(row.purgeAfter)
                ? Number(row.purgeAfter)
                : updatedAt + retentionMs,
            });
            cursor.continue();
          };
        }

        const legacyCachePolicies = [
          ["cached_classes", "classes"],
          ["cached_children", "children"],
          ["cached_attendance", "attendance"],
        ] as const;
        for (const [storeName, type] of legacyCachePolicies) {
          if (!db.objectStoreNames.contains(storeName)) continue;
          const store = req.transaction?.objectStore(storeName);
          if (!store) continue;
          const cursorRequest = store.openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            const row = cursor.value as Record<string, unknown>;
            const updatedAt = Number.isFinite(row.cachedAt) ? Number(row.cachedAt) : Date.now();
            const policy = cachePolicyFor(type);
            cursor.update({
              ...row,
              schemaVersion: OFFLINE_ROW_SCHEMA_VERSION,
              updatedAt,
              // Existing records are stale after migration, but can still serve
              // offline until their type-specific retention deadline.
              expiresAt: updatedAt,
              purgeAfter: updatedAt + policy.retentionMs,
            });
            cursor.continue();
          };
        }
      }
    };

    req.onsuccess = () => {
      _db = req.result;
      _db.onversionchange = () => {
        _db?.close();
        _db = null;
      };
      _opening = null;
      resolve(_db);
    };

    req.onerror = () => {
      _opening = null;
      reject(req.error);
    };

    req.onblocked = () => {
      _opening = null;
      reject(new Error("IndexedDB upgrade blocked"));
    };
  });

  return _opening;
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction error"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/**
 * Tenant isolation for legacy records: when a tenant is known, only rows
 * written for that exact tenant match. Rows created before tenant scoping
 * (or while the tenant was still resolving) only match an unknown tenant,
 * so a resolved tenant never reads another church's cached data.
 */
function tenantMatches(recordTenant: string | undefined, tenantId: string | undefined): boolean {
  return tenantId ? recordTenant === tenantId : !recordTenant;
}

/**
 * Writes replace legacy (pre-tenant-scoping) rows for the same user as well as
 * rows for the active tenant. A write with no resolved tenant only replaces
 * legacy rows, so it can never destroy another church's cache.
 */
function cacheWriteMatches(
  recordTenant: string | undefined,
  tenantId: string | undefined,
): boolean {
  if (!tenantId) return !recordTenant;
  return !recordTenant || recordTenant === tenantId;
}

/**
 * Pending attendance created before tenant scoping (or while the tenant was
 * still resolving) belongs to the signed-in user and must remain syncable.
 * The server re-checks the tenant, class permissions, and child membership,
 * so including these legacy rows cannot write across churches.
 */
function queueTenantMatches(
  recordTenant: string | undefined,
  tenantId: string | undefined,
): boolean {
  if (!tenantId) return true;
  return !recordTenant || recordTenant === tenantId;
}

function cacheRowKey(
  tenantId: string | undefined,
  userId: string,
  ...parts: string[]
): string {
  return [tenantId ?? "", userId, ...parts].join(":");
}

type CachedRecordInput<T> = Omit<
  T,
  "key" | "userId" | "tenantId" | "cachedAt" | "schemaVersion" | "updatedAt" | "expiresAt" | "purgeAfter"
> & { cachedAt?: number };

function offlineCacheMetadata(type: string, updatedAt: number) {
  const policy = cachePolicyFor(type);
  return {
    schemaVersion: OFFLINE_ROW_SCHEMA_VERSION,
    updatedAt,
    expiresAt: updatedAt + policy.ttlMs,
    purgeAfter: updatedAt + policy.retentionMs,
  };
}

function offlineCacheRowRetained(
  row: { schemaVersion?: number; purgeAfter?: number },
  now = Date.now(),
): boolean {
  return (
    row.schemaVersion === OFFLINE_ROW_SCHEMA_VERSION &&
    Number.isFinite(row.purgeAfter) &&
    Number(row.purgeAfter) > now
  );
}

// ---------------------------------------------------------------------------
// Attendance queue
// ---------------------------------------------------------------------------

/**
 * Enqueue a new attendance mutation for `userId`.
 * If there is already an unsynced (`pending` or `failed`) operation for the
 * same (userId, classId, date, childId), replace it with the new operation so
 * toggling status offline produces a single clean pending mutation.
 */
export async function enqueueAttendance(
  op: Omit<QueuedAttendanceOp, "syncState" | "attempts" | "queuedAt" | "retryable">,
): Promise<void> {
  if (!op.userId) return;
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  const store = tx.objectStore("attendance_queue");
  const index = store.index("userId_class_date_child");

  const existing = await idbRequest<QueuedAttendanceOp[]>(
    index.getAll([op.userId, op.classId, op.date, op.childId]),
  );

  for (const prev of existing) {
    if (
      (prev.syncState === "pending" || prev.syncState === "failed") &&
      queueTenantMatches(prev.tenantId, op.tenantId)
    ) {
      store.delete(prev.operationId);
    }
  }

  const entry: QueuedAttendanceOp = {
    ...op,
    syncState: "pending",
    attempts: 0,
    retryable: true,
    queuedAt: Date.now(),
  };
  store.put(entry);
  await txComplete(tx);
}

/**
 * Remove any unsynced (`pending` or `failed`) operations for a child/date
 * when an online submission succeeds directly.
 */
export async function supersedePendingForChild(
  userId: string,
  classId: string,
  date: string,
  childId: string,
  tenantId?: string,
): Promise<void> {
  if (!userId) return;
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  const store = tx.objectStore("attendance_queue");
  const index = store.index("userId_class_date_child");
  const existing = await idbRequest<QueuedAttendanceOp[]>(
    index.getAll([userId, classId, date, childId]),
  );
  for (const op of existing) {
    if (
      (op.syncState === "pending" || op.syncState === "failed") &&
      queueTenantMatches(op.tenantId, tenantId)
    ) {
      store.delete(op.operationId);
    }
  }
  await txComplete(tx);
}

/** Retrieve all operations for a user, optionally filtered by state and tenant. */
export async function getQueuedOps(
  userId: string,
  state?: SyncState,
  tenantId?: string,
): Promise<QueuedAttendanceOp[]> {
  if (!userId) return [];
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readonly");
  const store = tx.objectStore("attendance_queue");

  const rows = state
    ? await idbRequest<QueuedAttendanceOp[]>(store.index("userId_syncState").getAll([userId, state]))
    : await idbRequest<QueuedAttendanceOp[]>(store.index("userId").getAll(userId));
  return rows.filter((op) => queueTenantMatches(op.tenantId, tenantId));
}

/** Retrieve all unsynced operations (`pending`, `syncing`, `failed`) for a user. */
export async function getUnsyncedOps(
  userId: string,
  tenantId?: string,
): Promise<QueuedAttendanceOp[]> {
  const all = await getQueuedOps(userId, undefined, tenantId);
  return all
    .filter((op) => op.syncState !== "synced")
    .sort((a, b) => a.queuedAt - b.queuedAt);
}

/**
 * Reset any operations stranded in `syncing` (e.g. after a page reload or crash
 * mid-request) back to `pending` so they are safely retried with the same UUID.
 */
export async function recoverStaleSyncingOps(userId: string, tenantId?: string): Promise<number> {
  if (!userId) return 0;
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  const store = tx.objectStore("attendance_queue");
  const stale = (
    await idbRequest<QueuedAttendanceOp[]>(
      store.index("userId_syncState").getAll([userId, "syncing"]),
    )
  ).filter((op) => queueTenantMatches(op.tenantId, tenantId));
  for (const op of stale) {
    store.put({ ...op, syncState: "pending" });
  }
  await txComplete(tx);
  return stale.length;
}

/** Update a specific operation (e.g. after sync attempt). */
export async function updateQueuedOp(
  operationId: string,
  patch: Partial<Omit<QueuedAttendanceOp, "operationId">>,
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  const store = tx.objectStore("attendance_queue");
  const existing = await idbRequest<QueuedAttendanceOp | undefined>(store.get(operationId));
  if (!existing) {
    await txComplete(tx);
    return;
  }
  store.put({ ...existing, ...patch });
  await txComplete(tx);
}

/** Remove a specific queued operation. */
export async function removeQueuedOp(operationId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  tx.objectStore("attendance_queue").delete(operationId);
  await txComplete(tx);
}

/** Remove all synced operations for a user (housekeeping). */
export async function purgeSyncedOps(userId: string, tenantId?: string): Promise<void> {
  if (!userId) return;
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  const store = tx.objectStore("attendance_queue");
  const synced = await idbRequest<QueuedAttendanceOp[]>(
    store.index("userId_syncState").getAll([userId, "synced"]),
  );
  for (const op of synced) {
    if (queueTenantMatches(op.tenantId, tenantId)) store.delete(op.operationId);
  }
  await txComplete(tx);
}

/** Remove permanently rejected/failed operations when explicitly dismissed by user. */
export async function dismissFailedOps(userId: string, tenantId?: string): Promise<void> {
  if (!userId) return;
  const db = await openDb();
  const tx = db.transaction("attendance_queue", "readwrite");
  const store = tx.objectStore("attendance_queue");
  const failed = await idbRequest<QueuedAttendanceOp[]>(
    store.index("userId_syncState").getAll([userId, "failed"]),
  );
  for (const op of failed) {
    if (queueTenantMatches(op.tenantId, tenantId)) store.delete(op.operationId);
  }
  await txComplete(tx);
}

/** Count unsynced operations (`pending` + `failed`) for a user. */
export async function pendingCount(userId: string, tenantId?: string): Promise<number> {
  const ops = await getUnsyncedOps(userId, tenantId);
  return ops.length;
}

// ---------------------------------------------------------------------------
// Cache: classes
// ---------------------------------------------------------------------------

export async function cacheClasses(
  userId: string,
  classes: Array<CachedRecordInput<CachedClass>>,
  tenantId?: string,
): Promise<void> {
  if (!userId || !tenantId) return;
  const db = await openDb();
  const tx = db.transaction("cached_classes", "readwrite");
  const store = tx.objectStore("cached_classes");
  const existing = await idbRequest<CachedClass[]>(store.index("userId").getAll(userId));
  for (const row of existing) {
    if (row.key && cacheWriteMatches(row.tenantId, tenantId)) {
      store.delete(row.key);
    }
  }
  const now = Date.now();
  const metadata = offlineCacheMetadata("classes", now);
  for (const cls of classes) {
    store.put({
      ...cls,
      ...metadata,
      userId,
      ...(tenantId ? { tenantId } : {}),
      key: cacheRowKey(tenantId, userId, cls.id),
      cachedAt: now,
    });
  }
  await txComplete(tx);
}

export async function getCachedClasses(
  userId: string,
  tenantId?: string,
): Promise<CachedClass[]> {
  if (!userId) return [];
  const db = await openDb();
  const tx = db.transaction("cached_classes", "readonly");
  const store = tx.objectStore("cached_classes");
  const rows = await idbRequest<CachedClass[]>(store.index("userId").getAll(userId));
  return rows.filter(
    (row) => tenantMatches(row.tenantId, tenantId) && offlineCacheRowRetained(row),
  );
}

// ---------------------------------------------------------------------------
// Cache: children
// ---------------------------------------------------------------------------

export async function cacheChildren(
  userId: string,
  children: Array<CachedRecordInput<CachedChild>>,
  scopedClassId?: string,
  tenantId?: string,
): Promise<void> {
  if (!userId || !tenantId) return;
  const db = await openDb();
  const tx = db.transaction("cached_children", "readwrite");
  const store = tx.objectStore("cached_children");

  const existing = scopedClassId
    ? await idbRequest<CachedChild[]>(
        store.index("userId_classId").getAll([userId, scopedClassId]),
      )
    : await idbRequest<CachedChild[]>(store.index("userId").getAll(userId));

  for (const row of existing) {
    if (row.key && cacheWriteMatches(row.tenantId, tenantId)) {
      store.delete(row.key);
    }
  }

  const now = Date.now();
  const metadata = offlineCacheMetadata("children", now);
  for (const child of children) {
    store.put({
      ...child,
      ...metadata,
      userId,
      ...(tenantId ? { tenantId } : {}),
      key: cacheRowKey(tenantId, userId, child.id),
      cachedAt: now,
    });
  }
  await txComplete(tx);
}

export async function getCachedChildren(
  userId: string,
  classId?: string,
  tenantId?: string,
): Promise<CachedChild[]> {
  if (!userId) return [];
  const db = await openDb();
  const tx = db.transaction("cached_children", "readonly");
  const store = tx.objectStore("cached_children");

  const rows = classId
    ? await idbRequest<CachedChild[]>(store.index("userId_classId").getAll([userId, classId]))
    : await idbRequest<CachedChild[]>(store.index("userId").getAll(userId));
  return rows.filter(
    (row) => tenantMatches(row.tenantId, tenantId) && offlineCacheRowRetained(row),
  );
}

// ---------------------------------------------------------------------------
// Cache: attendance
// ---------------------------------------------------------------------------

export async function cacheAttendance(
  userId: string,
  entries: Array<CachedRecordInput<CachedAttendanceEntry>>,
  scope?: { date: string; classId?: string },
  tenantId?: string,
): Promise<void> {
  if (!userId || !tenantId) return;
  const db = await openDb();
  const tx = db.transaction("cached_attendance", "readwrite");
  const store = tx.objectStore("cached_attendance");

  if (scope) {
    const existing = scope.classId
      ? await idbRequest<CachedAttendanceEntry[]>(
          store.index("userId_classId_date").getAll([userId, scope.classId, scope.date]),
        )
      : await idbRequest<CachedAttendanceEntry[]>(
          store.index("userId_date").getAll([userId, scope.date]),
        );
    for (const row of existing) {
      if (cacheWriteMatches(row.tenantId, tenantId)) {
        store.delete(row.key);
      }
    }
  }

  const now = Date.now();
  const metadata = offlineCacheMetadata("attendance", now);
  for (const entry of entries) {
    store.put({
      ...entry,
      ...metadata,
      userId,
      ...(tenantId ? { tenantId } : {}),
      key: cacheRowKey(tenantId, userId, entry.classId, entry.date, entry.childId),
      cachedAt: now,
    });
  }
  await txComplete(tx);
}

export async function getCachedAttendance(
  userId: string,
  date: string,
  classId?: string,
  tenantId?: string,
): Promise<CachedAttendanceEntry[]> {
  if (!userId) return [];
  const db = await openDb();
  const tx = db.transaction("cached_attendance", "readonly");
  const store = tx.objectStore("cached_attendance");

  const rows = classId
    ? await idbRequest<CachedAttendanceEntry[]>(
        store.index("userId_classId_date").getAll([userId, classId, date]),
      )
    : await idbRequest<CachedAttendanceEntry[]>(
        store.index("userId_date").getAll([userId, date]),
      );
  return rows.filter(
    (row) => tenantMatches(row.tenantId, tenantId) && offlineCacheRowRetained(row),
  );
}

/** Remove a single cached attendance row when the status is cleared online. */
export async function removeCachedAttendance(
  userId: string,
  classId: string,
  date: string,
  childId: string,
  tenantId?: string,
): Promise<void> {
  if (!userId) return;
  const db = await openDb();
  const tx = db.transaction("cached_attendance", "readwrite");
  const store = tx.objectStore("cached_attendance");
  store.delete(cacheRowKey(tenantId, userId, classId, date, childId));
  await txComplete(tx);
}

// ---------------------------------------------------------------------------
// Query cache (tenant/user/permission scoped structured reads)
// ---------------------------------------------------------------------------

function queryTypeMatches(entryType: string, requested: string): boolean {
  if (requested === entryType) return true;
  if (requested.endsWith("*")) return entryType.startsWith(requested.slice(0, -1));
  return false;
}

function queryEntryMatchesScope(
  entry: PersistedQueryEntry,
  scope: {
    tenantId?: string;
    userId?: string;
    types?: string[];
    tags?: string[];
  },
): boolean {
  if (scope.tenantId && entry.tenantId !== scope.tenantId) return false;
  if (scope.userId && entry.userId !== scope.userId) return false;
  if (
    scope.types &&
    scope.types.length > 0 &&
    !scope.types.some((type) => queryTypeMatches(entry.type, type))
  ) {
    return false;
  }
  if (
    scope.tags &&
    scope.tags.length > 0 &&
    !scope.tags.some((tag) => entry.tags.includes(tag))
  ) {
    return false;
  }
  return true;
}

export async function getCachedQueryEntry(
  key: string,
): Promise<PersistedQueryEntry | undefined> {
  if (!key) return undefined;
  const db = await openDb();
  const tx = db.transaction("query_cache", "readonly");
  const raw = await idbRequest<PersistedQueryEntry | undefined>(
    tx.objectStore("query_cache").get(key),
  );
  if (!raw) return undefined;
  const decrypted = await decryptPayload(raw.data, `${raw.tenantId}:${raw.userId}`);
  if (decrypted === undefined) return undefined;
  return { ...raw, data: decrypted };
}

export async function putCachedQueryEntry(entry: PersistedQueryEntry): Promise<void> {
  if (!entry.key || !entry.tenantId || !entry.userId) return;
  const encryptedData = await encryptPayload(entry.data, `${entry.tenantId}:${entry.userId}`);
  const db = await openDb();
  const tx = db.transaction("query_cache", "readwrite");
  tx.objectStore("query_cache").put({
    ...entry,
    data: encryptedData,
    schemaVersion: QUERY_CACHE_SCHEMA_VERSION,
  });
  await txComplete(tx);
}

/**
 * List and decrypt all retained query-cache entries scoped to a single
 * (tenantId, userId) pair — used by the zero-PII offline App Shell.
 */
export async function listCachedQueryEntriesByScope(
  tenantId: string,
  userId: string,
  now = Date.now(),
): Promise<PersistedQueryEntry[]> {
  if (!tenantId || !userId || typeof indexedDB === "undefined") return [];
  const db = await openDb();
  const tx = db.transaction("query_cache", "readonly");
  const rows = await idbRequest<PersistedQueryEntry[]>(
    tx.objectStore("query_cache").index("tenantId_userId").getAll([tenantId, userId]),
  );
  const results: PersistedQueryEntry[] = [];
  for (const row of rows) {
    if (!Number.isFinite(row.purgeAfter) || row.purgeAfter <= now) continue;
    const data = await decryptPayload(row.data, `${tenantId}:${userId}`);
    if (data === undefined) continue;
    results.push({ ...row, data });
  }
  return results.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteCachedQueryEntries(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openDb();
  const tx = db.transaction("query_cache", "readwrite");
  const store = tx.objectStore("query_cache");
  for (const key of keys) store.delete(key);
  await txComplete(tx);
}

/**
 * Delete persisted query entries by tenant/user/type/tag. `all` must be set
 * explicitly to wipe the whole store so a bug cannot accidentally clear every
 * church's cache.
 */
export async function deleteCachedQueryEntriesByScope(scope: {
  tenantId?: string;
  userId?: string;
  types?: string[];
  tags?: string[];
  all?: boolean;
}): Promise<number> {
  const db = await openDb();
  const tx = db.transaction("query_cache", "readwrite");
  const store = tx.objectStore("query_cache");

  if (scope.all) {
    const count = await idbRequest<number>(store.count());
    store.clear();
    await txComplete(tx);
    return count;
  }

  const rows = await idbRequest<PersistedQueryEntry[]>(store.getAll());
  let deleted = 0;
  for (const row of rows) {
    if (queryEntryMatchesScope(row, scope)) {
      store.delete(row.key);
      deleted += 1;
    }
  }
  await txComplete(tx);
  return deleted;
}

export async function purgeExpiredQueryEntries(now = Date.now()): Promise<number> {
  const db = await openDb();
  const tx = db.transaction("query_cache", "readwrite");
  const store = tx.objectStore("query_cache");
  const rows = await idbRequest<PersistedQueryEntry[]>(store.getAll());
  let deleted = 0;
  for (const row of rows) {
    // `expiresAt` controls freshness only. Retain stale data for offline reads
    // until the explicit hard-retention deadline.
    if (!Number.isFinite(row.purgeAfter) || row.purgeAfter <= now) {
      store.delete(row.key);
      deleted += 1;
    }
  }
  await txComplete(tx);
  return deleted;
}

export async function clearQueryCache(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  const tx = db.transaction("query_cache", "readwrite");
  tx.objectStore("query_cache").clear();
  await txComplete(tx);
}

// ---------------------------------------------------------------------------
// Clear data (logout / user switch)
// ---------------------------------------------------------------------------

export async function clearOfflineData(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  const stores = [...ALL_STORES];
  const tx = db.transaction(stores, "readwrite");
  for (const name of stores) {
    tx.objectStore(name).clear();
  }
  await txComplete(tx);
  await clearOfflineEncryptionKeys().catch(() => undefined);
}

export async function clearUserOfflineData(userId: string): Promise<void> {
  if (!userId || typeof indexedDB === "undefined") return;
  const db = await openDb();
  const stores = [...ALL_STORES];
  const tx = db.transaction(stores, "readwrite");
  for (const name of stores) {
    const store = tx.objectStore(name);
    const keys = await idbRequest<IDBValidKey[]>(store.index("userId").getAllKeys(userId));
    for (const key of keys) {
      store.delete(key);
    }
  }
  await txComplete(tx);
}
