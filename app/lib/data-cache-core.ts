/**
 * Framework-agnostic core for the client data cache.
 *
 * A cache key contains the tenant, the signed-in user, a fingerprint of the
 * user's role/permissions/class scope, the data type, and the stable query
 * parameters. Two accounts, two churches, or two permission sets can therefore
 * never share an entry.
 */

export const CACHE_KEY_VERSION = "q3";
export const DEFAULT_CACHE_RETENTION_MS = 30 * 24 * 60 * 60_000;

export interface CacheIdentity {
  permissions?: string[] | null;
  role?: string | null;
  servantRole?: string | null;
  servantId?: string | null;
  classIds?: string[] | null;
  ledClassIds?: string[] | null;
}

export interface CacheScope {
  tenantId: string | null;
  userId: string | null;
  /** Fingerprint of role, permissions, and class scope. */
  identity: string;
}

export interface CacheEntry<T = unknown> {
  key: string;
  tenantId: string | null;
  userId: string | null;
  type: string;
  tags: string[];
  data: T;
  updatedAt: number;
  expiresAt: number;
  purgeAfter: number;
}

export interface CacheInvalidation {
  types?: string[];
  tags?: string[];
  tenantId?: string | null;
  userId?: string | null;
  /** Explicit opt-in for a full wipe; an empty invalidation is a no-op. */
  all?: boolean;
}

export interface CachePolicy {
  ttlMs: number;
  /** Maximum local retention after which even stale offline data is removed. */
  retentionMs: number;
  persist: boolean;
}

const DEFAULT_TTL_MS = 15 * 60_000;

const TYPE_POLICIES: Record<string, CachePolicy> = {
  classes: { ttlMs: 6 * 60 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  children: { ttlMs: 30 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  servants: { ttlMs: 6 * 60 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  news: { ttlMs: 5 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  "news.latest": { ttlMs: 5 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  analytics: { ttlMs: 10 * 60_000, retentionMs: 14 * 24 * 60 * 60_000, persist: true },
  followUps: { ttlMs: 5 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  attendance: { ttlMs: 5 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  "attendance.sessions": { ttlMs: 10 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
  notifications: { ttlMs: 5 * 60_000, retentionMs: 30 * 24 * 60 * 60_000, persist: true },
};

/** Exposed for tests that need the exact policy without duplicating numbers. */
export const CACHE_TYPE_POLICIES: Readonly<Record<string, CachePolicy>> = TYPE_POLICIES;

export function cachePolicyFor(type: string): CachePolicy {
  return TYPE_POLICIES[type] ?? {
    ttlMs: DEFAULT_TTL_MS,
    retentionMs: DEFAULT_CACHE_RETENTION_MS,
    persist: true,
  };
}

export function ttlForType(type: string): number {
  return cachePolicyFor(type).ttlMs;
}

/**
 * Deterministic JSON with sorted object keys and omitted `undefined` values.
 * Query parameters therefore produce the same key regardless of property order.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function sortedStrings(values?: string[] | null): string[] {
  return [...new Set((values ?? []).filter(Boolean))].sort();
}

/** Permissions and role scope part of the cache key. */
export function permissionFingerprint(identity?: CacheIdentity | null): string {
  if (!identity) return "anon";
  return hashString(
    stableStringify({
      role: identity.role ?? "",
      servantRole: identity.servantRole ?? "",
      servantId: identity.servantId ?? "",
      permissions: sortedStrings(identity.permissions),
      classIds: sortedStrings(identity.classIds),
      ledClassIds: sortedStrings(identity.ledClassIds),
    }),
  );
}

export function resolveCacheScope(
  user: (CacheIdentity & { id?: string | null }) | null | undefined,
  tenantId: string | null,
): CacheScope {
  return {
    tenantId: tenantId ?? null,
    userId: user?.id ?? null,
    identity: permissionFingerprint(user ?? null),
  };
}

export function buildCacheKey(input: {
  type: string;
  params?: unknown;
  scope: CacheScope;
}): string {
  const { type, params, scope } = input;
  const tenant = scope.tenantId ?? "?";
  const user = scope.userId ?? "?";
  const paramsPart = params === undefined ? "" : `:${stableStringify(params)}`;
  return `${CACHE_KEY_VERSION}:${tenant}:${user}:${scope.identity}:${type}${paramsPart}`;
}

export function isEntryFresh(entry: CacheEntry, now = Date.now()): boolean {
  return entry.expiresAt > now;
}

export function isEntryRetained(entry: CacheEntry, now = Date.now()): boolean {
  return entry.purgeAfter > now;
}

export function createCacheEntry<T>(input: {
  type: string;
  params?: unknown;
  tags?: string[];
  data: T;
  scope: CacheScope;
  ttlMs?: number;
  now?: number;
}): CacheEntry<T> {
  const updatedAt = input.now ?? Date.now();
  const ttlMs = input.ttlMs ?? ttlForType(input.type);
  return {
    key: buildCacheKey({
      type: input.type,
      params: input.params,
      scope: input.scope,
    }),
    tenantId: input.scope.tenantId,
    userId: input.scope.userId,
    type: input.type,
    tags: input.tags ?? [],
    data: input.data,
    updatedAt,
    expiresAt: updatedAt + ttlMs,
    purgeAfter: updatedAt + cachePolicyFor(input.type).retentionMs,
  };
}

function typeMatches(entryType: string, requested: string): boolean {
  if (requested === entryType) return true;
  if (requested.endsWith("*")) return entryType.startsWith(requested.slice(0, -1));
  return false;
}

/**
 * Whether an entry should be dropped by an invalidation. An invalidation with
 * no type/tag/all selector is intentionally a no-op rather than a wipe.
 */
export function matchesInvalidation(
  entry: Pick<CacheEntry, "type" | "tags" | "tenantId" | "userId">,
  invalidation: CacheInvalidation,
): boolean {
  if (invalidation.all) return true;
  if (
    !invalidation.types?.length &&
    !invalidation.tags?.length
  ) {
    return false;
  }
  if (invalidation.tenantId && entry.tenantId !== invalidation.tenantId) {
    return false;
  }
  if (invalidation.userId && entry.userId !== invalidation.userId) {
    return false;
  }
  const typeOk =
    !invalidation.types?.length ||
    invalidation.types.some((type) => typeMatches(entry.type, type));
  if (!typeOk) return false;
  if (
    invalidation.tags?.length &&
    !invalidation.tags.some((tag) => entry.tags.includes(tag))
  ) {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Process-wide memory tier (shared by every hook instance)
// ---------------------------------------------------------------------------

const memory = new Map<string, CacheEntry>();

export function readMemoryEntry<T = unknown>(key: string): CacheEntry<T> | undefined {
  return memory.get(key) as CacheEntry<T> | undefined;
}

export function writeMemoryEntry(entry: CacheEntry): void {
  memory.set(entry.key, entry);
}

export function deleteMemoryEntries(invalidation: CacheInvalidation): number {
  let deleted = 0;
  for (const [key, entry] of memory) {
    if (matchesInvalidation(entry, invalidation)) {
      memory.delete(key);
      deleted += 1;
    }
  }
  return deleted;
}

export function clearMemoryEntries(): void {
  memory.clear();
}

export function memoryEntryCount(): number {
  return memory.size;
}
