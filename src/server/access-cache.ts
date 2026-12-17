import type { AccessContext } from './access.ts';

export type CachedTenantAccessContext = AccessContext & { permissions: string[] };

/**
 * Maximum delay (15 seconds) before permission/role/membership mutations
 * propagate to other serverless instances. Calling
 * `invalidateAccessContextCache` immediately clears only the current instance.
 */
export const ACCESS_CONTEXT_TTL_MS = 15_000;
const ACCESS_CONTEXT_MAX_ENTRIES = 500;

interface CachedAccessContextEntry {
  userId: string;
  expiresAt: number;
  value: CachedTenantAccessContext;
}

const accessContextCache = new Map<string, CachedAccessContextEntry>();

export function cloneAccessContext<T extends CachedTenantAccessContext>(access: T): T {
  return {
    ...access,
    classIds: [...access.classIds],
    ledClassIds: [...(access.ledClassIds ?? [])],
    permissions: [...access.permissions],
    serviceIds: [...(access.serviceIds ?? [])],
    adminServiceIds: [...(access.adminServiceIds ?? [])],
    serviceKeyById: access.serviceKeyById ? { ...access.serviceKeyById } : undefined,
    availableServices: access.availableServices?.map((service) => ({ ...service })),
  };
}

export function getCachedAccessContext(
  tenantId: string,
  userId: string,
  now = Date.now(),
): CachedTenantAccessContext | null {
  const cacheKey = `${tenantId}:${userId}`;
  const cached = accessContextCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cloneAccessContext(cached.value);
  }
  if (cached) accessContextCache.delete(cacheKey);
  return null;
}

export function setCachedAccessContext(
  tenantId: string,
  userId: string,
  access: CachedTenantAccessContext,
  now = Date.now(),
): void {
  const cacheKey = `${tenantId}:${userId}`;
  if (accessContextCache.size >= ACCESS_CONTEXT_MAX_ENTRIES) {
    for (const [key, entry] of accessContextCache) {
      if (entry.expiresAt <= now) accessContextCache.delete(key);
    }
    if (accessContextCache.size >= ACCESS_CONTEXT_MAX_ENTRIES) {
      const oldestKey = accessContextCache.keys().next().value;
      if (oldestKey) accessContextCache.delete(oldestKey);
    }
  }
  accessContextCache.set(cacheKey, {
    userId,
    expiresAt: now + ACCESS_CONTEXT_TTL_MS,
    value: cloneAccessContext(access),
  });
}

/**
 * Drop cached authorization snapshots after user, role, servant, class,
 * service-membership, or password-reset mutations.
 *
 * Pass a user id to invalidate only that account, or omit it to clear all.
 *
 * Cross-instance note: `accessContextCache` lives in process memory on the
 * current serverless instance, so calling this clears only the instance that
 * handled the mutation. Other warm instances continue serving their cached
 * snapshot until `ACCESS_CONTEXT_TTL_MS` (15 seconds) expires, which is the
 * intentional maximum propagation delay across instances.
 */
export function invalidateAccessContextCache(userId?: string): void {
  if (!userId) {
    accessContextCache.clear();
    return;
  }
  for (const [key, entry] of accessContextCache) {
    if (entry.userId === userId) accessContextCache.delete(key);
  }
}
