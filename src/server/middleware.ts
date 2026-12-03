import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, verifyAccessToken, type JwtUserPayload } from './auth';
import { query, queryOne } from './db';
import {
  canReadClass,
  isClassLeaderAccess,
  isPrivilegedRole,
  readAllClassesEnabled,
  type AccessContext,
} from './access';
import { requireTenantContext } from './tenant/context';
import { findServantForUser } from './servants';
import { emailVerificationAllowsSignIn } from './email-verification';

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
 * Privileged roles (admin / priest / مسؤول / أب كاهن) can access all classes.
 * Every other user is restricted to the classes explicitly assigned to their
 * servant record or matching their grade list.
 */
export type TenantAccessContext = AccessContext & { permissions: string[] };

export async function getAccessContext(user: JwtUserPayload): Promise<TenantAccessContext> {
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

  let permissions: string[] = [];
  try {
    const rows = await query<{ code: string }>(
      `SELECT DISTINCT p."code"
       FROM "user_roles" ur
       JOIN "role_permissions" rp ON rp."roleId" = ur."roleId"
       JOIN "permissions" p ON p."code" = rp."permissionCode"
       WHERE ur."userId" = $1`,
      [user.sub],
    );
    permissions = rows.map((row) => row.code);
  } catch {
    // A tenant that has not run the RBAC migration yet keeps legacy access.
  }

  const privileged =
    isPrivilegedRole(user.role, null) ||
    isPrivilegedRole(account?.role, servant?.role) ||
    permissions.includes('settings.write');

  const scoped = await query<{ id: string }>(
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

  const led = servant
    ? await query<{ id: string }>(
        `SELECT "id" FROM "classes" WHERE "leadServantId" = $1`,
        [servant.id],
      )
    : [];

  // Missing setting means this is a legacy tenant that kept broad reads.
  // Provisioning writes an explicit `false` for every new church.
  let readAllClasses = true;
  try {
    const setting = await queryOne<{ value: unknown }>(
      `SELECT "value" FROM "church_settings" WHERE "key" = 'access.readAllClasses' LIMIT 1`,
    );
    if (setting) readAllClasses = readAllClassesEnabled(setting.value);
  } catch {
    // Pre-settings tenants keep the previous behaviour.
  }

  return {
    privileged,
    classIds: [...new Set(scoped.map((row) => row.id))],
    ledClassIds: [...new Set(led.map((row) => row.id))],
    userId: user.sub,
    role: account?.role || user.role,
    servantId: servant?.id ?? null,
    servantRole: servant?.role ?? null,
    permissions,
    readAllClasses,
  };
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

  // Check the database on each authenticated request so disabled accounts (or
  // unverified accounts when email verification is active) cannot use old tokens.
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

export function unauthorized(message = 'لازم تسجّل الدخول الأول') {
  return NextResponse.json({ message, code: 'UNAUTHORIZED', statusCode: 401 }, { status: 401 });
}

export function forbidden(message = 'مش مسموح لك بالوصول', code = 'FORBIDDEN') {
  return NextResponse.json({ message, code, statusCode: 403 }, { status: 403 });
}

export function notFound(message = 'العنصر غير موجود') {
  return NextResponse.json({ message, code: 'NOT_FOUND', statusCode: 404 }, { status: 404 });
}

export function conflict(message: string, code = 'CONFLICT') {
  return NextResponse.json({ message, code, statusCode: 409 }, { status: 409 });
}

export function serverError(message = 'حدث خطأ في الخادم') {
  return NextResponse.json({ message, code: 'SERVER_ERROR', statusCode: 500 }, { status: 500 });
}
