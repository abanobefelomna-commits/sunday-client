import { NextResponse } from 'next/server';
import { queryOne } from '@/src/server/db';
import {
  verifyDummyPassword,
  verifyPassword,
  accessCookie,
  issueRefreshToken,
  signAccessToken,
  normalizeEmail,
  refreshCookie,
  sessionCookie,
} from '@/src/server/auth';
import { badRequest, unauthorized, serverError, getAccessContext } from '@/src/server/middleware';
import { applyTenantCookie, withResolvedTenant } from '@/src/server/tenant/route';
import { getTenantBySlug, hostIdentifiesTenant } from '@/src/server/tenant/resolve';
import { runWithTenant } from '@/src/server/tenant/context';
import { ROLE_SELECTION_COOKIE } from '@/src/server/role-selection';
import { SERVICE_SELECTION_COOKIE } from '@/src/server/service-selection';
import { findActiveMembershipsByIdentifier } from '@/src/server/platform/memberships';
import { resolveJoinCode } from '@/src/server/church-join-code';
import {
  getRequestIp,
  requireSameOrigin,
} from '@/src/server/security';
import {
  applyProgressiveLoginDelay,
  checkLoginIdentityLimits,
  checkLoginIpLimit,
} from '@/src/server/login-hardening';
import { emailVerificationAllowsSignIn } from '@/src/server/email-verification';
import { userLocaleColumnAvailable } from '@/src/server/user-locale';
import { toMediaDescriptor } from '@/src/server/upload';
import { normalizePhone } from '@/app/lib/phone';

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const ip = getRequestIp(req);
  const ipThrottle = await checkLoginIpLimit(ip);
  if (!ipThrottle.allowed) return ipThrottle.response;

  let body: {
    email?: string;
    phone?: string;
    password?: string;
    church?: string;
    churchSlug?: string;
    churchCode?: string;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات الدخول غير صالحة');
  }

  const rawIdentifier = String(body.email || body.phone || '').trim();
  // Phone numbers may arrive as +20…, 0020… or 01…; accounts created before
  // normalization are still matched by exactly what the member typed.
  const identifier = rawIdentifier.includes('@')
    ? normalizeEmail(rawIdentifier)
    : normalizePhone(rawIdentifier) ?? rawIdentifier;
  const password = typeof body.password === 'string' ? body.password : '';
  let explicitSlug = (body.church || body.churchSlug || '').trim().toLowerCase() || null;
  const rawChurchCode = typeof body.churchCode === 'string' ? body.churchCode.trim() : '';

  if (!identifier || !password) {
    return badRequest('البريد الإلكتروني أو رقم الهاتف وكلمة المرور مطلوبة');
  }

  // Enforce IP+account, per-account (across IPs), and church-code limits
  // BEFORE resolveJoinCode so failed church codes are counted and throttled.
  const identityThrottle = await checkLoginIdentityLimits({
    ip,
    identifier,
    hasChurchCode: Boolean(rawChurchCode),
    priorAttempts: ipThrottle.maxFailuresObserved,
  });
  if (!identityThrottle.allowed) return identityThrottle.response;
  const attemptsObserved = identityThrottle.maxFailuresObserved;

  if (rawChurchCode) {
    const resolved = await resolveJoinCode(rawChurchCode);
    if (!resolved.ok) {
      if (resolved.reason === 'unavailable') {
        return serverError('تعذر التحقق من رمز الكنيسة الآن. حاول مرة أخرى لاحقًا.');
      }
      await applyProgressiveLoginDelay(attemptsObserved);
      return badRequest('رمز الكنيسة غير صالح أو منتهي الصلاحية');
    }
    if (explicitSlug && explicitSlug !== resolved.slug) {
      await applyProgressiveLoginDelay(attemptsObserved);
      return badRequest('رمز الكنيسة لا يخص الكنيسة المحددة');
    }
    explicitSlug = resolved.slug;
  }

  let hostBound = false;
  try {
    hostBound = await hostIdentifiesTenant(req);
  } catch {
    hostBound = false;
  }

  // On the central domain (when the Host does not identify a church and no
  // church was explicitly specified), resolve the user's church from the
  // central Platform Database membership index instead of probing tenant DBs.
  if (!hostBound && !explicitSlug) {
    try {
      let memberships = await findActiveMembershipsByIdentifier(identifier);
      if (memberships.length === 0 && rawIdentifier !== identifier) {
        memberships = await findActiveMembershipsByIdentifier(rawIdentifier);
      }
      if (memberships.length === 0) {
        await verifyDummyPassword(password);
        await applyProgressiveLoginDelay(attemptsObserved);
        return unauthorized('بيانات الدخول غير صحيحة');
      }
      if (memberships.length > 1) {
        // Verify the password before revealing multi-church membership so
        // unauthenticated attackers cannot enumerate accounts across churches.
        const isEmail = identifier.includes('@');
        let checkedRealHash = false;
        let verifiedAnyChurch = false;

        for (const membership of memberships.slice(0, 10)) {
          const candidateTenant = await getTenantBySlug(membership.slug);
          if (!candidateTenant || candidateTenant.status !== 'active') continue;
          const matched = await runWithTenant(candidateTenant, async () => {
            const candidateUser = await queryOne<{
              password: string;
              isActive: boolean;
              emailVerified: boolean;
            }>(
              isEmail
                ? `SELECT "password", "isActive", "emailVerified" FROM "users" WHERE lower("email") = $1 LIMIT 1`
                : `SELECT "password", "isActive", "emailVerified" FROM "users" WHERE "phone" IN ($1, $2) ORDER BY ("phone" = $1) DESC LIMIT 1`,
              isEmail ? [identifier] : [identifier, rawIdentifier],
            );
            if (!candidateUser) return { checked: false, valid: false };
            const ok = await verifyPassword(candidateUser.password, password);
            return {
              checked: true,
              valid:
                ok &&
                candidateUser.isActive &&
                emailVerificationAllowsSignIn({ emailVerified: candidateUser.emailVerified }),
            };
          });
          if (matched.checked) checkedRealHash = true;
          if (matched.valid) verifiedAnyChurch = true;
        }

        if (!verifiedAnyChurch) {
          if (!checkedRealHash) {
            await verifyDummyPassword(password);
          }
          await applyProgressiveLoginDelay(attemptsObserved);
          return unauthorized('بيانات الدخول غير صحيحة');
        }

        return NextResponse.json(
          {
            code: 'AMBIGUOUS_CHURCH_MEMBERSHIP',
            message:
              'هذا الحساب مرتبط بأكثر من كنيسة ولا يمكن تحديد الكنيسة تلقائيًا. يرجى الدخول من رابط كنيستك أو التواصل مع الإدارة.',
          },
          { status: 409 },
        );
      }
      explicitSlug = memberships[0].slug;
    } catch (error) {
      console.error('Central membership resolution error:', error instanceof Error ? error.name : 'UnknownError');
      return serverError('تعذر تحديد الكنيسة الآن. حاول مرة أخرى لاحقًا.');
    }
  }

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      const isEmail = identifier.includes('@');
      const hasLocale = await userLocaleColumnAvailable();
      const user = await queryOne<{
        id: string;
        name: string;
        email: string;
        phone: string;
        role: string;
        grades: string[];
        avatar: string | null;
        password: string;
        isActive: boolean;
        emailVerified: boolean;
        locale?: 'ar' | 'en' | null;
      }>(
        isEmail
          ? `SELECT "id", "name", "email", "phone", "role", "grades", "avatar", "password", "isActive", "emailVerified"${hasLocale ? ', "locale"' : ''}
             FROM "users" WHERE lower("email") = $1 LIMIT 1`
          : `SELECT "id", "name", "email", "phone", "role", "grades", "avatar", "password", "isActive", "emailVerified"${hasLocale ? ', "locale"' : ''}
             FROM "users" WHERE "phone" IN ($1, $2) ORDER BY ("phone" = $1) DESC LIMIT 1`,
        isEmail ? [identifier] : [identifier, rawIdentifier],
      );

      if (!user) {
        await verifyDummyPassword(password);
        await applyProgressiveLoginDelay(attemptsObserved);
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      const isValid = await verifyPassword(user.password, password);
      if (!isValid) {
        await applyProgressiveLoginDelay(attemptsObserved);
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      if (!user.isActive) {
        await applyProgressiveLoginDelay(attemptsObserved);
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      if (
        !emailVerificationAllowsSignIn({
          emailVerified: user.emailVerified,
        })
      ) {
        await applyProgressiveLoginDelay(attemptsObserved);
        return unauthorized('بيانات الدخول غير صحيحة');
      }

      const { password: _pw, isActive: _active, avatar: rawAvatar, ...safeUser } = user;
      void _pw;
      void _active;
      const avatarMeta = toMediaDescriptor(rawAvatar, `/api/users/${user.id}/avatar`);

      const payload = {
        sub: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        tid: tenant.churchId,
      };
      // A fresh sign-in always starts at role selection, so a role or service
      // left in cookies by a previous session is ignored here and cleared below.
      const access = await runWithTenant(
        { ...tenant, requestedRole: null, requestedServiceKey: null },
        () => getAccessContext(payload),
      );
      const accessToken = await signAccessToken(payload);

      const refreshToken = await issueRefreshToken(user.id);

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
          services: access.serviceScoped ? (access.availableServices ?? []) : [],
          canViewAllServices: access.allServices === true,
          selectedServiceKey: access.selectedServiceKey ?? null,
          activeRole: null,
          availableRoles: access.availableRoles ?? [],
        },
        church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
      });

      const [accessName, accessValue, accessOptions] = accessCookie(accessToken);
      res.cookies.set(accessName, accessValue, accessOptions);

      const [refreshName, refreshVal, refreshOpts] = refreshCookie(
        refreshToken.token,
        refreshToken.expiresAt,
      );
      res.cookies.set(refreshName, refreshVal, refreshOpts);

      const [sessionName, sessionValue, sessionOptions] = sessionCookie(refreshToken.expiresAt);
      res.cookies.set(sessionName, sessionValue, sessionOptions);

      const secureCookie = process.env.NODE_ENV === 'production';
      res.cookies.set(ROLE_SELECTION_COOKIE, '', {
        httpOnly: true,
        secure: secureCookie,
        sameSite: 'lax',
        path: '/',
        expires: new Date(0),
      });
      res.cookies.set(SERVICE_SELECTION_COOKIE, '', {
        httpOnly: false,
        secure: secureCookie,
        sameSite: 'lax',
        path: '/',
        expires: new Date(0),
      });

      return applyTenantCookie(res, tenant.slug);
    } catch (error) {
      console.error('Login error:', error instanceof Error ? error.name : 'UnknownError');
      return serverError('حدث خطأ أثناء تسجيل الدخول');
    }
  }, { ignoreCookie: true });
}
