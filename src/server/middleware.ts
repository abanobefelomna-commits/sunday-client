import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, verifyAccessToken, type JwtUserPayload } from './auth';
import { query, queryOne } from './db';
import {
  canReadClass,
  isClassLeaderAccess,
  isMissingRelationError,
  isPriestAccess,
  resolvePrivilegedAccess,
  resolveReadAllClasses,
  type AccessContext,
} from './access';
import { requireTenantContext, getTenantContext } from './tenant/context';
import { findServantForUser } from './servants';
import { emailVerificationAllowsSignIn } from './email-verification';
import {
  loadServiceAccess,
  loadServiceClassIds,
  readExplicitServiceKey,
  resolveRequestedServiceId,
} from './services';

export {
  canAssignServantRole,
  canManageServantRecord,
  canManageServantsInClass,
  canReadAttendanceAudit,
  canReadClass,
  canReadServantAttendance,
  canWriteClass,
  canWriteServantAttendance,
  canViewPrivateNotes,
  effectiveClassIds,
  hasBroadClassRead,
  isChurchWideAttendanceManager,
  isClassLeaderAccess,
  readAllClassesEnabled,
  readScopeClassIds,
  servantAttendanceClassScope,
} from './access';
export type { AccessContext } from './access';

/**
 * Resolve the current user's role, linked servant and class scope.
 * Privileged roles (admin / priest / Ù…Ø³Ø¤ÙˆÙ„ / Ø£Ø¨ ÙƒØ§Ù‡Ù†) can access all classes.
 * Every other user is restricted to the classes explicitly assigned to their
 * servant record or matching their grade list.
 */
export type TenantAccessContext = AccessContext & { permissions: string[] };

const ACCESS_CONTEXT_TTL_MS = 15_000;
const ACCESS_CONTEXT_MAX_ENTRIES = 500;

interface CachedAccessContext {
  userId: string;
  expiresAt: number;
  value: TenantAccessContext;
}

const accessContextCache = new Map<string, CachedAccessContext>();

function cloneAccessContext(access: TenantAccessContext): TenantAccessContext {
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

/**
 * Drop cached authorization snapshots after user, role, or servant mutations.
 * Pass a user id to invalidate only that account, or omit it to clear all.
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

export async function getAccessContext(user: JwtUserPayload): Promise<TenantAccessContext> {
  const tenantId = getTenantContext()?.churchId ?? 'unknown';
  const cacheKey = `${tenantId}:${user.sub}`;
  const now = Date.now();
  const cached = accessContextCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cloneAccessContext(cached.value);
  }
  if (cached) accessContextCache.delete(cacheKey);

  const permissionsPromise = query<{ code: string }>(
    `SELECT DISTINCT p."code"
     FROM "user_roles" ur
     JOIN "role_permissions" rp ON rp."roleId" = ur."roleId"
     JOIN "permissions" p ON p."code" = rp."permissionCode"
     WHERE ur."userId" = $1`,
    [user.sub],
  ).then(
    (rows) => rows.map((row) => row.code),
    (error: unknown) => {
      // A tenant that has not run the RBAC migration yet keeps legacy access,
      // but a real database error must not be mistaken for a missing table.
      if (isMissingRelationError(error)) return [];
      throw error;
    },
  );

  const readAllClassesPromise = queryOne<{ value: unknown }>(
    `SELECT "value" FROM "church_settings" WHERE "key" = 'access.readAllClasses' LIMIT 1`,
  ).then(
    (setting) => resolveReadAllClasses({ found: Boolean(setting), value: setting?.value }),
    (error: unknown) => resolveReadAllClasses({ error }),
  );

  const account = await queryOne<{
    role: string;
    phone: string;
    email: string | null;
    grades: string[] | null;
  }>(
    `SELECT "role", "phone", "email", "grades" FROM "users" WHERE "id" = $1 LIMIT 1`,
    [user.sub],
  );

  // Prefer the explicit account link. Legacy phone/email matching is only
  // used for unlinked rows and only when it is unambiguous.
  const servant = account
    ? await findServantForUser({
        userId: user.sub,
        phone: account.phone,
        email: account.email,
      })
    : null;

  const accountRole: string = account?.role ?? '';
  const servantRole = servant?.role ?? null;

  const scopedPromise = query<{ id: string }>(
    `SELECT DISTINCT "id" FROM (
       SELECT sc."classesId" AS "id"
       FROM "servants_classes" sc
       WHERE $1::uuid IS NOT NULL AND sc."servantsId" = $1
       UNION
       SELECT c."id"
       FROM "classes" c
       WHERE COALESCE(array_length($2::text[], 1), 0) > 0
         AND c."grade"::text = ANY($2::text[])
     ) scoped`,
    [servant?.id ?? null, account?.grades ?? []],
  );

  const ledPromise = servant
    ? query<{ id: string }>(
        `SELECT "id" FROM "classes" WHERE "leadServantId" = $1`,
        [servant.id],
      )
    : Promise.resolve([] as Array<{ id: string }>);

  const priest = isPriestAccess({ role: accountRole, servantRole });
  const serviceAccessPromise = loadServiceAccess(user.sub, { priest });

  const [permissions, readAllClasses, scoped, led, serviceAccess] = await Promise.all([
    permissionsPromise,
    readAllClassesPromise,
    scopedPromise,
    ledPromise,
    serviceAccessPromise,
  ]);

  // Privilege is derived only from live database rows and explicit RBAC
  // permissions; a stale JWT role can never elevate an account.
  const privileged = resolvePrivilegedAccess({
    accountRole,
    servantRole,
    permissions,
  });

  let classIds = [...new Set(scoped.map((row) => row.id))];
  let ledClassIds = [...new Set(led.map((row) => row.id))];

  // Multi-service churches: an administrator is limited to the classes of the
  // services they administer, and every other account to the classes of the
  // services where it holds an active membership. Priests keep church-wide
  // visibility and a single-service church keeps the legacy behaviour.
  if (
    serviceAccess.schemaPresent &&
    serviceAccess.serviceScoped &&
    !serviceAccess.allServices
  ) {
    const allowedClasses = new Set(
      await loadServiceClassIds(serviceAccess.serviceIds),
    );
    classIds = classIds.filter((id) => allowedClasses.has(id));
    ledClassIds = ledClassIds.filter((id) => allowedClasses.has(id));

    if (privileged && serviceAccess.adminServiceIds.length > 0) {
      const adminClassIds = await loadServiceClassIds(serviceAccess.adminServiceIds);
      classIds = [...new Set([...classIds, ...adminClassIds])];
    }
  }

  // A service switcher choice narrows the account to one service. The choice
  // is validated against the active memberships, and a stale or spoofed value
  // is ignored instead of failing the request. Priests keep church-wide
  // visibility by design; legacy and single-service churches are unchanged.
  const requestedServiceKey = getTenantContext()?.requestedServiceKey ?? null;
  const selection = resolveRequestedServiceId(serviceAccess, requestedServiceKey);
  const selectedServiceId = selection.ok ? selection.serviceId : null;
  if (selectedServiceId && !serviceAccess.allServices) {
    const selectedClassIds = new Set(await loadServiceClassIds([selectedServiceId]));
    classIds = classIds.filter((id) => selectedClassIds.has(id));
    ledClassIds = ledClassIds.filter((id) => selectedClassIds.has(id));
  }

  const allowedServiceIds = new Set(
    serviceAccess.allServices
      ? serviceAccess.activeServices.map((service) => service.id)
      : serviceAccess.serviceIds,
  );
  const availableServices = serviceAccess.activeServices
    .filter((service) => allowedServiceIds.has(service.id))
    .map((service) => ({ id: service.id, key: service.key, name: service.name }));

  const access: TenantAccessContext = {
    privileged,
    classIds,
    ledClassIds,
    userId: user.sub,
    role: accountRole,
    servantId: servant?.id ?? null,
    servantRole,
    permissions,
    readAllClasses,
    serviceIds: serviceAccess.serviceIds,
    adminServiceIds: serviceAccess.adminServiceIds,
    allServices: serviceAccess.allServices,
    serviceScoped: serviceAccess.serviceScoped,
    serviceKeyById: serviceAccess.serviceKeyById,
    availableServices,
    selectedServiceId,
    selectedServiceKey: selectedServiceId
      ? serviceAccess.serviceKeyById[selectedServiceId] ?? null
      : null,
  };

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
    userId: user.sub,
    expiresAt: now + ACCESS_CONTEXT_TTL_MS,
    value: cloneAccessContext(access),
  });

  return access;
}

/**
 * Broad capability gate used by routes that then apply per-record scope.
 * Class leaders pass this gate only because their actual access is narrowed
 * through `canManageServantsInClass` / `canManageServantRecord`.
 */
export async function canManageServants(user: JwtUserPayload): Promise<boolean> {
  const access = await getAccessContext(user);
  return (
    access.privileged ||
    access.permissions?.includes('servants.write') === true ||
    isClassLeaderAccess(access)
  );
}

export async function authorizeClass(
  user: JwtUserPayload,
  classId: string | null | undefined,
  allowPrivileged = true,
) {
  const access = await getAccessContext(user);
  if (allowPrivileged && access.privileged) return true;
  return canReadClass(access, classId);
}

/**
 * Authenticate a tenant HttpOnly session cookie and prove it belongs to the tenant
 * resolved from the request host. A token from church A can never be replayed
 * against church B, even if a request parameter is changed.
 */
export async function getAuthUser(req: Request): Promise<JwtUserPayload | null> {
  const token = readCookie(req.headers.get('cookie'), ACCESS_COOKIE);
  if (!token) return null;

  const user = await verifyAccessToken(token);
  if (!user) return null;

  let tenant;
  try {
    tenant = requireTenantContext();
  } catch {
    return null;
  }
  if (user.tid !== tenant.churchId) return null;
  if (['suspended', 'archived', 'failed', 'pending', 'provisioning'].includes(tenant.status)) {
    return null;
  }

  // Check the database on each authenticated request so disabled accounts
  // cannot use old tokens.
  const account = await queryOne<{ emailVerified: boolean; isActive: boolean }>(
    `SELECT "emailVerified", "isActive" FROM "users" WHERE "id" = $1 LIMIT 1`,
    [user.sub],
  );
  if (!account?.isActive || !emailVerificationAllowsSignIn({ emailVerified: account.emailVerified })) {
    return null;
  }

  return user;
}

function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0 || pair.slice(0, separator).trim() !== name) continue;
    return pair.slice(separator + 1).trim() || null;
  }
  return null;
}

export function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

export function badRequest(message: string, code = 'BAD_REQUEST') {
  return NextResponse.json({ message, code, statusCode: 400 }, { status: 400 });
}

export function unauthorized(message = 'Ù„Ø§Ø²Ù… ØªØ³Ø¬Ù‘Ù„ Ø§Ù„Ø¯Ø®ÙˆÙ„ Ø§Ù„Ø£ÙˆÙ„') {
  return NextResponse.json({ message, code: 'UNAUTHORIZED', statusCode: 401 }, { status: 401 });
}

export function forbidden(message = 'Ù…Ø´ Ù…Ø³Ù…ÙˆØ­ Ù„Ùƒ Ø¨Ø§Ù„ÙˆØµÙˆÙ„', code = 'FORBIDDEN') {
  return NextResponse.json({ message, code, statusCode: 403 }, { status: 403 });
}

/**
 * Reject a client-selected service that the account may not address. The
 * selector is display-only, but answering 403 keeps the contract explicit
 * instead of silently returning another service's data.
 */
export function forbiddenServiceSelection(
  req: Request,
  access: Pick<AccessContext, 'serviceScoped' | 'allServices' | 'serviceIds' | 'serviceKeyById'>,
) {
  const resolution = resolveRequestedServiceId(access, readExplicitServiceKey(req));
  if (resolution.ok) return null;
  return resolution.code === 'SERVICE_UNKNOWN'
    ? forbidden('Ø§Ù„Ø®Ø¯Ù…Ø© Ø§Ù„Ù…Ø·Ù„ÙˆØ¨Ø© ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯Ø©', 'SERVICE_UNKNOWN')
    : forbidden('ØºÙŠØ± Ù…Ø³Ù…ÙˆØ­ Ù„Ùƒ Ø¨Ø§Ù„ÙˆØµÙˆÙ„ Ø¥Ù„Ù‰ Ù‡Ø°Ù‡ Ø§Ù„Ø®Ø¯Ù…Ø©', 'SERVICE_NOT_ALLOWED');
}

export function notFound(message = 'Ø§Ù„Ø¹Ù†ØµØ± ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯') {
  return NextResponse.json({ message, code: 'NOT_FOUND', statusCode: 404 }, { status: 404 });
}

export function conflict(message: string, code = 'CONFLICT') {
  return NextResponse.json({ message, code, statusCode: 409 }, { status: 409 });
}

export function serverError(message = 'Ø­Ø¯Ø« Ø®Ø·Ø£ ÙÙŠ Ø§Ù„Ø®Ø§Ø¯Ù…') {
  return NextResponse.json({ message, code: 'SERVER_ERROR', statusCode: 500 }, { status: 500 });
}


