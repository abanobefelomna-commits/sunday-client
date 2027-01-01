import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, verifyAccessToken, type JwtUserPayload } from './auth';
import { query, queryOne } from './db';
import {
  canOpenClassDetails,
  isClassLeaderAccess,
  isServiceScopedAccess,
  isMissingRelationError,
  isPriestAccess,
  resolvePrivilegedAccess,
  resolveReadAllClasses,
  resolveServicePrivilege,
  type AccessContext,
} from './access';
import { requireTenantContext, getTenantContext } from './tenant/context';
import { findServantForUser } from './servants';
import { safeDecodeURIComponent } from './security';
import { emailVerificationAllowsSignIn } from './email-verification';
import {
  getCachedAccessContext,
  getCachedAuthStatus,
  setCachedAccessContext,
  setCachedAuthStatus,
  type CachedTenantAccessContext,
} from './access-cache';
import { measureTiming } from './server-timing';
import {
  loadServiceAccess,
  loadServiceClassIds,
  normalizeServiceKey,
  pickDefaultServiceId,
  readExplicitServiceKey,
  resolveRequestedServiceId,
} from './services';
import {
  actingIdentity,
  narrowServiceAccessForRole,
  normalizeSelectableRole,
  resolveAvailableRoles,
  type SelectableRole,
} from './role-selection';

export {
  canAssignServantRole,
  canManageServantRecord,
  canManageServantsInClass,
  canReadAttendanceAudit,
  canOpenClassDetails,
  canReadClass,
  canReadServantAttendance,
  canWriteClass,
  canWriteServantAttendance,
  canViewClassSummary,
  canViewPrivateNotes,
  classSummaryServiceIds,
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
 * Privileged roles (admin / priest / مسؤول / أب كاهن) can access all classes.
 * Every other user is restricted to the classes explicitly assigned to their
 * servant record or matching their grade list.
 */
export { ACCESS_CONTEXT_TTL_MS, invalidateAccessContextCache } from './access-cache';
export type TenantAccessContext = CachedTenantAccessContext;

export async function getAccessContext(user: JwtUserPayload): Promise<TenantAccessContext> {
  return measureTiming('access', async () => {
  const tenantId = getTenantContext()?.churchId ?? 'unknown';
  const requestedServiceKey = getTenantContext()?.requestedServiceKey ?? null;
  // The snapshot is narrowed to the selected service, so the (normalised)
  // selection is part of the cache key. Without it, switching service would
  // keep serving the previous service's scope for up to the cache TTL.
  // The chosen role narrows the same snapshot, so it is part of the key too:
  // a priest and the same person acting as a servant must never share an entry.
  const requestedRole = normalizeSelectableRole(getTenantContext()?.requestedRole ?? null);
  const cacheTenantKey = `${tenantId}#${normalizeServiceKey(requestedServiceKey) ?? ''}#${requestedRole ?? ''}`;
  const now = Date.now();
  const cached = getCachedAccessContext(cacheTenantKey, user.sub, now);
  if (cached) {
    return cached;
  }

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

  const [loadedPermissions, readAllClasses, scoped, led, loadedServiceAccess] = await Promise.all([
    permissionsPromise,
    readAllClassesPromise,
    scopedPromise,
    ledPromise,
    serviceAccessPromise,
  ]);

  const realLedClassIds = [...new Set(led.map((row) => row.id))];

  // Roles the account really holds, rebuilt from live database rows on every
  // request. The `ss_role` cookie is only honoured when it names one of them;
  // a forged, stale or revoked value leaves the session with no role selected.
  const availableRoles = resolveAvailableRoles({
    priest,
    accountAdminPrivileged:
      !priest &&
      resolvePrivilegedAccess({
        accountRole,
        servantRole,
        permissions: loadedPermissions,
      }),
    isServantAccount:
      accountRole === 'servant' || accountRole === 'خادم' || servantRole === 'خادم',
    isClassLeader: isClassLeaderAccess({ servantRole, ledClassIds: realLedClassIds }),
    schemaPresent: loadedServiceAccess.schemaPresent,
    serviceScoped: loadedServiceAccess.serviceScoped,
    activeServices: [...loadedServiceAccess.activeServices]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((service) => ({ id: service.id, key: service.key, name: service.name })),
    memberships: loadedServiceAccess.memberships.map((membership) => ({
      serviceId: membership.serviceId,
      role: membership.role,
    })),
  });
  const actingRole: SelectableRole | null =
    requestedRole && availableRoles.some((entry) => entry.role === requestedRole)
      ? requestedRole
      : null;

  // With a valid role chosen the session acts as that role alone: identity,
  // permissions, led classes and service reach of every other role are dropped.
  // Without one, behaviour is exactly the legacy combined view.
  let effectiveRole = accountRole;
  let effectiveServantRole = servantRole;
  let permissions = loadedPermissions;
  let serviceAccess = loadedServiceAccess;
  let actingLedClassIds = realLedClassIds;
  if (actingRole && actingRole !== 'priest') {
    const identity = actingIdentity(actingRole);
    effectiveRole = identity.role;
    effectiveServantRole = identity.servantRole;
    if (actingRole !== 'admin') {
      permissions = loadedPermissions.filter((code) => code !== 'settings.write');
    }
    if (actingRole !== 'class_leader') actingLedClassIds = [];
    serviceAccess = {
      ...loadedServiceAccess,
      ...narrowServiceAccessForRole(
        {
          serviceIds: loadedServiceAccess.serviceIds,
          adminServiceIds: loadedServiceAccess.adminServiceIds,
          allServices: loadedServiceAccess.allServices,
          scoped: loadedServiceAccess.schemaPresent && loadedServiceAccess.serviceScoped,
        },
        actingRole,
        availableRoles,
      ),
    };
  }

  // Privilege is derived only from live database rows and explicit RBAC
  // permissions; a stale JWT role can never elevate an account.
  const accountPrivileged = resolvePrivilegedAccess({
    accountRole: effectiveRole,
    servantRole: effectiveServantRole,
    permissions,
  });

  let classIds = [...new Set(scoped.map((row) => row.id))];
  let ledClassIds = [...new Set(actingLedClassIds)];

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

    if (accountPrivileged && serviceAccess.adminServiceIds.length > 0) {
      const adminClassIds = await loadServiceClassIds(serviceAccess.adminServiceIds);
      classIds = [...new Set([...classIds, ...adminClassIds])];
    }
  }

  // A service switcher choice narrows the account to one service. The choice
  // is validated against the active memberships, and a stale or spoofed value
  // is ignored instead of failing the request. Priests keep church-wide
  // visibility by design; legacy and single-service churches are unchanged.
  const selection = resolveRequestedServiceId(serviceAccess, requestedServiceKey);
  let selectedServiceId = selection.ok ? selection.serviceId : null;
  const scopedAccount =
    serviceAccess.schemaPresent && serviceAccess.serviceScoped && !serviceAccess.allServices;
  // A multi-service account always views exactly one service. Without a valid
  // choice it gets its first own service, never a mixed view of all of them.
  if (!selectedServiceId && scopedAccount) {
    selectedServiceId = pickDefaultServiceId({
      activeServices: serviceAccess.activeServices,
      serviceIds: serviceAccess.serviceIds,
    });
  }
  if (selectedServiceId && !serviceAccess.allServices) {
    const selectedClassIds = new Set(await loadServiceClassIds([selectedServiceId]));
    classIds = classIds.filter((id) => selectedClassIds.has(id));
    ledClassIds = ledClassIds.filter((id) => selectedClassIds.has(id));
  }
  // A priest sees every service, but an explicit switcher choice narrows the
  // lists to that one service so data of two services is never mixed.
  let selectedServiceClassIds: string[] | undefined;
  if (selectedServiceId && serviceAccess.allServices) {
    selectedServiceClassIds = await loadServiceClassIds([selectedServiceId]);
  }

  // Administrator privilege only applies inside a service the account
  // administers; membership in another service never raises it.
  const privileged = resolveServicePrivilege({
    accountPrivileged,
    serviceScoped: serviceAccess.schemaPresent && serviceAccess.serviceScoped,
    allServices: serviceAccess.allServices,
    serviceIds: serviceAccess.serviceIds,
    adminServiceIds: serviceAccess.adminServiceIds,
    selectedServiceId,
  });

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
    role: effectiveRole,
    servantId: servant?.id ?? null,
    servantRole: effectiveServantRole,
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
    selectedServiceClassIds,
    actingRole,
    availableRoles,
  };

  setCachedAccessContext(cacheTenantKey, user.sub, access, now);

  return access;
  });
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
  // `privileged` is evaluated for the selected service only, so in a
  // multi-service church it must not short-circuit the per-class scope check.
  if (allowPrivileged && access.privileged && !isServiceScopedAccess(access)) return true;
  return canOpenClassDetails(access, classId);
}

/**
 * Authenticate a tenant HttpOnly session cookie and prove it belongs to the tenant
 * resolved from the request host. A token from church A can never be replayed
 * against church B, even if a request parameter is changed.
 */
export async function getAuthUser(req: Request): Promise<JwtUserPayload | null> {
  return measureTiming('auth', async () => {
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

  // Check cached account status (15s TTL, invalidated immediately on this
  // instance when accounts are updated/disabled) so every request does not
  // pay a full database round trip before starting route work.
  const cachedStatus = getCachedAuthStatus(tenant.churchId, user.sub);
  const account =
    cachedStatus ??
    (await queryOne<{ emailVerified: boolean; isActive: boolean }>(
      `SELECT "emailVerified", "isActive" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [user.sub],
    ));
  if (!account) return null;
  if (!cachedStatus) {
    setCachedAuthStatus(tenant.churchId, user.sub, {
      isActive: Boolean(account.isActive),
      emailVerified: Boolean(account.emailVerified),
    });
  }
  if (!account.isActive || !emailVerificationAllowsSignIn({ emailVerified: account.emailVerified })) {
    return null;
  }

  return user;
  });
}

function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0 || pair.slice(0, separator).trim() !== name) continue;
    const value = pair.slice(separator + 1).trim();
    return value ? safeDecodeURIComponent(value) : null;
  }
  return null;
}

/**
 * Every API response from an authenticated tenant route must stay out of
 * shared and browser caches, including error responses: a cached 401/403/404
 * would otherwise outlive a login, a permission change, or a church switch.
 */
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

export function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(data, {
    status,
    headers: { ...NO_STORE_HEADERS, ...headers },
  });
}

export function badRequest(message: string, code = 'BAD_REQUEST') {
  return NextResponse.json(
    { message, code, statusCode: 400 },
    { status: 400, headers: NO_STORE_HEADERS },
  );
}

export function unauthorized(message = 'لازم تسجّل الدخول الأول') {
  return NextResponse.json(
    { message, code: 'UNAUTHORIZED', statusCode: 401 },
    { status: 401, headers: NO_STORE_HEADERS },
  );
}

export function forbidden(message = 'مش مسموح لك بالوصول', code = 'FORBIDDEN') {
  return NextResponse.json(
    { message, code, statusCode: 403 },
    { status: 403, headers: NO_STORE_HEADERS },
  );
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
    ? forbidden('الخدمة المطلوبة غير موجودة', 'SERVICE_UNKNOWN')
    : forbidden('غير مسموح لك بالوصول إلى هذه الخدمة', 'SERVICE_NOT_ALLOWED');
}

export function notFound(message = 'العنصر غير موجود') {
  return NextResponse.json(
    { message, code: 'NOT_FOUND', statusCode: 404 },
    { status: 404, headers: NO_STORE_HEADERS },
  );
}

export function conflict(message: string, code = 'CONFLICT') {
  return NextResponse.json(
    { message, code, statusCode: 409 },
    { status: 409, headers: NO_STORE_HEADERS },
  );
}

export function serverError(message = 'حدث خطأ في الخادم') {
  return NextResponse.json(
    { message, code: 'SERVER_ERROR', statusCode: 500 },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}


