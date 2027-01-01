import type { NextResponse } from 'next/server';
import { withTenant } from '@/src/server/tenant/route';
import {
  badRequest,
  forbidden,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  unauthorized,
} from '@/src/server/middleware';
import {
  ROLE_SELECTION_COOKIE,
  resolveRoleSelection,
  type RoleSelectionFailure,
} from '@/src/server/role-selection';
import { SERVICE_SELECTION_COOKIE } from '@/src/server/service-selection';

/** Same lifetime as the refresh session the role choice belongs to. */
const SELECTION_MAX_AGE_SECONDS =
  Number(process.env.REFRESH_TTL_DAYS || 7) * 24 * 60 * 60;

const FAILURE_MESSAGES: Record<RoleSelectionFailure, string> = {
  ROLE_UNKNOWN: 'الدور المطلوب غير معروف',
  ROLE_NOT_ALLOWED: 'غير مسموح لك باستخدام هذا الدور',
  SERVICE_REQUIRED: 'اختر الخدمة للمتابعة',
  SERVICE_NOT_ALLOWED: 'غير مسموح لك بالدخول إلى هذه الخدمة بهذا الدور',
  SERVICE_NOT_APPLICABLE: 'دور الأب الكاهن لا يحتاج إلى اختيار خدمة',
};

function setSelectionCookies(
  res: NextResponse,
  role: string,
  serviceKey: string | null,
) {
  const secure = process.env.NODE_ENV === 'production';

  // HttpOnly: the browser never reads or edits the role. The server validates
  // it against live memberships on every request anyway.
  res.cookies.set(ROLE_SELECTION_COOKIE, role, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SELECTION_MAX_AGE_SECONDS,
  });

  if (serviceKey) {
    // Readable by the client for display wording only (see service-context.ts).
    res.cookies.set(SERVICE_SELECTION_COOKIE, serviceKey, {
      httpOnly: false,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: SELECTION_MAX_AGE_SECONDS,
    });
  } else {
    // A priest works at church scope; a leftover service choice must not
    // narrow the dashboard, and no service is ever defaulted for them.
    res.cookies.set(SERVICE_SELECTION_COOKIE, '', {
      httpOnly: false,
      secure,
      sameSite: 'lax',
      path: '/',
      expires: new Date(0),
    });
  }
}

/** Roles the signed-in account really holds, and the one currently active. */
async function GETHandler(req: Request) {
  const auth = await getAuthUser(req);
  if (!auth) return unauthorized('لازم تسجّل الدخول الأول');

  const access = await getAccessContext(auth);
  return jsonResponse({
    activeRole: access.actingRole ?? null,
    availableRoles: access.availableRoles ?? [],
    selectedServiceKey: access.selectedServiceKey ?? null,
  });
}

/**
 * Choose the role (and, when needed, the service) for this session.
 *
 * Nothing in the body is trusted: the role must be one the account holds in
 * the database right now, and the service must belong to that role.
 */
async function POSTHandler(req: Request) {
  const auth = await getAuthUser(req);
  if (!auth) return unauthorized('لازم تسجّل الدخول الأول');

  let body: { role?: unknown; serviceKey?: unknown };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات الاختيار غير صالحة');
  }

  const access = await getAccessContext(auth);
  const selection = resolveRoleSelection(access.availableRoles ?? [], {
    role: body?.role,
    serviceKey: body?.serviceKey,
  });

  if (!selection.ok) {
    const message = FAILURE_MESSAGES[selection.code];
    if (selection.code === 'ROLE_UNKNOWN' || selection.code === 'SERVICE_REQUIRED') {
      return badRequest(message, selection.code);
    }
    return forbidden(message, selection.code);
  }

  const res = jsonResponse({
    activeRole: selection.role,
    selectedServiceKey: selection.service?.key ?? null,
    redirectTo: '/dashboard',
  }) as NextResponse;
  setSelectionCookies(res, selection.role, selection.service?.key ?? null);
  return res;
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
