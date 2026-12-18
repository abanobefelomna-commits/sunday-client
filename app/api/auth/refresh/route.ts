import { applyTenantCookie, withTenant } from '@/src/server/tenant/route';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { queryOne } from '@/src/server/db';
import {
  verifyAndRotateRefreshToken,
  accessCookie,
  issueRefreshToken,
  revokeAllUserRefreshTokens,
  signAccessToken,
  refreshCookie,
  sessionCookie,
  REFRESH_COOKIE,
} from '@/src/server/auth';
import { unauthorized, serverError, getAccessContext } from '@/src/server/middleware';
import { requireTenantContext } from '@/src/server/tenant/context';
import { getRequestIp, rateLimitedResponse, requireSameOrigin } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { emailVerificationAllowsSignIn } from '@/src/server/email-verification';
import { toMediaDescriptor } from '@/src/server/upload';

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const limit = await rateLimitDurable(`refresh:${getRequestIp(req)}`, 60, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(REFRESH_COOKIE)?.value;

    if (!token) {
      return unauthorized('جلسة الدخول منتهية أو غير موجودة');
    }

    const rotated = await verifyAndRotateRefreshToken(token);
    if (!rotated) {
      return unauthorized('جلسة الدخول منتهية أو غير صالحة');
    }

    const tenant = requireTenantContext();

    const user = await queryOne<{
      id: string;
      name: string;
      email: string;
      phone: string;
      role: string;
      grades: string[];
      avatar: string | null;
      isActive: boolean;
      emailVerified: boolean;
    }>(
      `SELECT "id", "name", "email", "phone", "role", "grades", "avatar", "isActive", "emailVerified"
       FROM "users" WHERE "id" = $1 LIMIT 1`,
      [rotated.userId],
    );

    if (!user) {
      return unauthorized('جلسة الدخول غير صالحة');
    }
    if (!user.isActive || !emailVerificationAllowsSignIn({ emailVerified: user.emailVerified })) {
      await revokeAllUserRefreshTokens(user.id);
      return unauthorized('الجلسة غير صالحة');
    }

    const { isActive: _active, avatar: rawAvatar, ...safeUser } = user;
    void _active;
    const avatarMeta = toMediaDescriptor(rawAvatar, `/api/users/${user.id}/avatar`);

    const payload = {
      sub: user.id,
      role: user.role,
      name: user.name,
      email: user.email,
      tid: tenant.churchId,
    };
    const access = await getAccessContext(payload);
    const accessToken = await signAccessToken(payload);

    const newRefreshToken = await issueRefreshToken(user.id);

    const res = NextResponse.json({
      user: {
        ...safeUser,
        avatar: avatarMeta.url,
        hasAvatar: avatarMeta.hasMedia,
        avatarVersion: avatarMeta.version,
        servantRole: access.servantRole,
        servantId: access.servantId,
        classIds: access.classIds,
        ledClassIds: access.ledClassIds ?? [],
        permissions: access.permissions,
        services: access.serviceScoped && !access.allServices
          ? (access.availableServices ?? [])
          : [],
        selectedServiceKey: access.selectedServiceKey ?? null,
      },
      church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
    });

    const [accessName, accessValue, accessOptions] = accessCookie(accessToken);
    res.cookies.set(accessName, accessValue, accessOptions);

    const [refreshName, refreshVal, refreshOpts] = refreshCookie(
      newRefreshToken.token,
      newRefreshToken.expiresAt,
    );
    res.cookies.set(refreshName, refreshVal, refreshOpts);

    const [sessionName, sessionValue, sessionOptions] = sessionCookie(newRefreshToken.expiresAt);
    res.cookies.set(sessionName, sessionValue, sessionOptions);

    return applyTenantCookie(res, tenant.slug);
  } catch (error) {
    console.error('Refresh error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('حدث خطأ أثناء تجديد الجلسة');
  }
}

export const POST = withTenant(POSTHandler);
