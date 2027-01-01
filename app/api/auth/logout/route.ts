import { after, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  ACCESS_COOKIE,
  clearAccessCookieOptions,
  clearRefreshCookieOptions,
  REFRESH_COOKIE,
  revokeRefreshToken,
} from '@/src/server/auth';
import { requireSameOrigin } from '@/src/server/security';
import { SESSION_COOKIE, SESSION_COOKIE_PATH } from '@/app/lib/session';
import { ROLE_SELECTION_COOKIE } from '@/src/server/role-selection';
import { SERVICE_SELECTION_COOKIE } from '@/src/server/service-selection';
import { resolveTenantRequest } from '@/src/server/tenant/resolve';
import { runWithTenant } from '@/src/server/tenant/context';

function appendLegacyCookieExpiry(
  response: NextResponse,
  name: string,
  sameSite: 'Strict' | 'Lax',
) {
  response.headers.append(
    'Set-Cookie',
    `${name}=; Path=/api/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=${sameSite}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`,
  );
}

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const cookieStore = await cookies();
  const token = cookieStore.get(REFRESH_COOKIE)?.value;

  if (token) {
    after(async () => {
      try {
        const tenant = await resolveTenantRequest(req);
        if (tenant.ok) {
          await runWithTenant(tenant.tenant, () => revokeRefreshToken(token));
        }
      } catch {
        // Cookie clearing and the logout response do not depend on the database.
      }
    });
  }

  const res = NextResponse.json({ message: 'تم تسجيل الخروج بنجاح' });

  // Clear refresh cookie at path /
  const clearOpts = clearRefreshCookieOptions();
  res.cookies.set(REFRESH_COOKIE, '', clearOpts);

  // Access tokens are HttpOnly cookies and must be removed on every logout.
  res.cookies.set(ACCESS_COOKIE, '', clearAccessCookieOptions());

  res.cookies.set('tenant_slug', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: new Date(0),
  });

  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: SESSION_COOKIE_PATH,
    expires: new Date(0),
  });
  // The chosen role and service belong to the session that is ending.
  res.cookies.set(ROLE_SELECTION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: new Date(0),
  });
  res.cookies.set(SERVICE_SELECTION_COOKIE, '', {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: new Date(0),
  });
  appendLegacyCookieExpiry(res, REFRESH_COOKIE, 'Strict');
  appendLegacyCookieExpiry(res, ACCESS_COOKIE, 'Strict');
  appendLegacyCookieExpiry(res, SESSION_COOKIE, 'Lax');

  return res;
}

export const POST = POSTHandler;
