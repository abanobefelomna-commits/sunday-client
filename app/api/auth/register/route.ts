import { NextResponse } from 'next/server';
import { query, queryOne } from '@/src/server/db';
import {
  hashPassword,
  accessCookie,
  issueRefreshToken,
  normalizeEmail,
  refreshCookie,
  sessionCookie,
  signAccessToken,
  validatePasswordStrength,
  verifyPassword,
} from '@/src/server/auth';
import {
  badRequest,
  conflict,
  getAccessContext, invalidateAccessContextCache,
  serverError,
} from '@/src/server/middleware';
import { syncServantFromUser } from '@/src/server/servants';
import { applyTenantCookie, withResolvedTenant } from '@/src/server/tenant/route';
import { hostIdentifiesTenant } from '@/src/server/tenant/resolve';
import {
  hasGlobalEmailMembership,
  removeUserMembership,
  upsertUserMembership,
} from '@/src/server/platform/memberships';
import {
  consumeChurchRoleCode,
  releaseChurchRoleCode,
} from '@/src/server/platform/church-code-redemption';
import {
  resolveRegistrationCode,
  type ResolvedRegistrationCode,
} from '@/src/server/platform/registration-codes';
import {
  getRequestIp,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  createRoleRequest,
  isRoleRequestRole,
  roleRequestsSupported,
  type RoleRequestRole,
} from '@/src/server/platform/role-requests';
import { notifyRoleRequestReviewers } from '@/src/server/role-request-routing';
import { isUuid } from '@/src/server/validation';
import { CLASS_MEMBERSHIP_REQUEST_NOTE } from '@/src/server/class-requests';
import {
  DEFAULT_SERVICE_KEY,
  grantSingleActiveServiceMembership,
  isServiceKey,
  listActiveServices,
  normalizeServiceKey,
  createServiceMembershipRequest,
  loadUserServiceStatuses,
  upsertServiceMembership,
  type ServiceKey,
} from '@/src/server/services';
import { normalizePhone, samePhone } from '@/app/lib/phone';

const RETIRED_CODE_MESSAGE = 'لا حاجة لكود، اختر دورك';

interface RequestedClass {
  id: string;
  name: string;
  grade: string;
}

/**
 * Member self-registration.
 *
 * Every member account is stored in the selected church database and receives
 * a local session immediately; mailbox verification is not part of sign-in.
 *
 * Only the administrator and priest invitations carry a role. The client never
 * supplies a role: a code is resolved on the server, and every registration
 * without an admin/priest code is an ordinary servant. Servant and class-leader
 * choices are recorded as pending class requests that grant no access until a
 * church manager approves them.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  let body: {
    name?: string;
    email?: string;
    phone?: string;
    phoneCountry?: string;
    password?: string;
    requestClassLeadership?: boolean;
    classId?: string;
    serviceKey?: string;
    church?: string;
    churchSlug?: string;
    churchCode?: string;
    /**
     * Optional request for the administrator or priest role. It never grants
     * anything: the account is created as an ordinary servant and the Super
     * Admin decides the request.
     */
    requestedRole?: unknown;
    /** Legacy field; deliberately ignored. */
    grades?: unknown;
    /** Legacy field; deliberately ignored. */
    role?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات التسجيل غير صالحة');
  }

  const ip = getRequestIp(req);
  const limit = await rateLimitDurable(`register:${ip}`, 5, 60 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const requestedSlug = typeof body.church === 'string'
    ? body.church
    : typeof body.churchSlug === 'string'
      ? body.churchSlug
      : '';
  let explicitSlug = requestedSlug.trim().toLowerCase() || null;

  if (
    body.requestClassLeadership !== undefined &&
    typeof body.requestClassLeadership !== 'boolean'
  ) {
    return badRequest('طلب قيادة الفصل غير صالح');
  }
  const leadershipRequestIntent = body.requestClassLeadership === true;

  if (
    body.requestedRole !== undefined &&
    body.requestedRole !== null &&
    body.requestedRole !== '' &&
    body.requestedRole !== 'servant' &&
    body.requestedRole !== 'class_leader' &&
    !isRoleRequestRole(body.requestedRole)
  ) {
    return badRequest('الدور المطلوب غير صالح');
  }
  // An admin/priest registration code (the optional legacy path) wins over a
  // role request: only one of the two ever applies.
  const roleRequest: RoleRequestRole | null =
    !String(body.churchCode ?? '').trim() && isRoleRequestRole(body.requestedRole)
      ? body.requestedRole
      : null;
  if (roleRequest && !(await roleRequestsSupported())) {
    return NextResponse.json(
      { error: 'طلبات الأدوار غير متاحة حاليًا. حاول لاحقًا.', code: 'ROLE_REQUESTS_UNAVAILABLE' },
      { status: 503 },
    );
  }

  // One registration code is validated centrally. The server resolves its
  // purpose, church, and authorized role; the client cannot choose a role and
  // cannot name a different church id.
  const rawChurchCode = typeof body.churchCode === 'string' ? body.churchCode.trim() : '';
  let resolvedCode: ResolvedRegistrationCode | null = null;
  if (rawChurchCode) {
    if (rawChurchCode.length > 64) {
      return badRequest('رمز التسجيل غير صالح أو منتهي الصلاحية');
    }
    try {
      resolvedCode = await resolveRegistrationCode(rawChurchCode);
    } catch (error) {
      console.error(
        '[register] registration code lookup failed:',
        error instanceof Error ? error.name : 'UnknownError',
      );
      return serverError('تعذر التحقق من رمز الكنيسة الآن. حاول مرة أخرى لاحقًا.');
    }
    if (!resolvedCode) {
      return badRequest('رمز التسجيل غير صالح أو منتهي الصلاحية أو تم استخدامه');
    }
    // Servant and class-leader registration is open. Their old invitation codes
    // are retired rather than silently downgraded or upgraded.
    if (resolvedCode.purpose === 'join' || resolvedCode.purpose === 'class_leader') {
      return badRequest(RETIRED_CODE_MESSAGE);
    }
    if (explicitSlug && explicitSlug !== resolvedCode.churchSlug) {
      return badRequest('رمز الدعوة لا يخص الكنيسة المحددة');
    }
    explicitSlug = resolvedCode.churchSlug;
  }

  // Without a code the tenant must come from an explicit slug or its verified
  // church host.
  if (!explicitSlug) {
    let hostOk = false;
    try {
      hostOk = await hostIdentifiesTenant(req);
    } catch {
      hostOk = false;
    }
    if (!hostOk) {
      return badRequest('اختر كنيستك من قائمة الكنائس أو استخدم رابط كنيستك');
    }
  }

  return withResolvedTenant(
    req,
    explicitSlug,
    async (_req, tenant) => {
      let consumedRolePurpose: 'admin' | 'priest' | null = null;
      let roleCodeId: string | null = null;
      const releaseReservedCode = async () => {
        if (roleCodeId && consumedRolePurpose) {
          await releaseChurchRoleCode({
            codeId: roleCodeId,
            churchId: tenant.churchId,
            purpose: consumedRolePurpose,
          });
          consumedRolePurpose = null;
          roleCodeId = null;
        }
      };

      try {
        const name = String(body.name || '').trim();
        const email = normalizeEmail(String(body.email || ''));
        const rawPhone = String(body.phone || '').trim();
        const phone = normalizePhone(rawPhone, String(body.phoneCountry || 'EG')) ?? '';
        const password = typeof body.password === 'string' ? body.password : '';

        if (!name || !email || !rawPhone || !password) {
          return badRequest('الاسم، البريد الإلكتروني، رقم الهاتف، وكلمة المرور مطلوبة');
        }
        if (!phone) return badRequest('رقم الهاتف غير صحيح. اختر الدولة ثم اكتب الرقم');
        if (name.length > 160) return badRequest('الاسم أطول من الحد المسموح');

        // The password is always owned by this application and stored as an
        // Argon2id hash in the church's own database. No external credential
        // provider is consulted during registration or sign-in.
        const passwordError = validatePasswordStrength(password);
        if (passwordError) return badRequest(passwordError);

        // ---------------------------------------------------------------------
        // Role resolution — the server owns it. Only an admin/priest code can
        // produce a privileged account; everything else is an ordinary servant.
        // ---------------------------------------------------------------------
        const codePurpose = resolvedCode?.purpose ?? null;
        if (resolvedCode && resolvedCode.churchId !== tenant.churchId) {
          return badRequest('رمز الدعوة لا يخص الكنيسة المحددة');
        }
        const authorizedRole = resolvedCode?.role ?? 'servant';
        const isPrivileged = authorizedRole === 'admin' || authorizedRole === 'priest';
        const accountRole: 'servant' | 'admin' | 'priest' = isPrivileged
          ? (authorizedRole as 'admin' | 'priest')
          : 'servant';
        const servantRole: string = authorizedRole === 'admin'
          ? 'admin'
          : authorizedRole === 'priest'
            ? 'priest'
            : 'servant';

        // An administrator code is bound to one service. The service the
        // applicant picked in the form must be that same service: a code for
        // one service can never register an administrator of another.
        const requestedServiceKeyInput = normalizeServiceKey(body.serviceKey);
        // The registration flow is church -> service -> role -> data, so in a
        // multi-service church an administrator must also have chosen the
        // service explicitly, and it must be the service the code is bound to.
        // A priest registers once for the whole church: any service value sent
        // with a priest registration is ignored and never becomes a membership.
        const activeServices = authorizedRole === 'priest' || roleRequest === 'priest'
          ? []
          : await listActiveServices();
        const serviceScopedRegistration = activeServices.length > 1 && authorizedRole !== 'priest';
        let adminCodeService: ServiceKey = DEFAULT_SERVICE_KEY;
        if (authorizedRole === 'admin') {
          adminCodeService = isServiceKey(resolvedCode?.serviceKey)
            ? resolvedCode!.serviceKey!
            : DEFAULT_SERVICE_KEY;
          if (requestedServiceKeyInput && requestedServiceKeyInput !== adminCodeService) {
            return badRequest('رمز المسؤول مخصص لخدمة أخرى غير التي اخترتها');
          }
          if (serviceScopedRegistration && !requestedServiceKeyInput) {
            return badRequest('اختر الخدمة التي تريد إدارتها');
          }
        }

        // Service selection is part of the public registration flow once a
        // church has more than one active service. A single-service church
        // keeps the legacy automatic membership, and a tenant without the
        // services schema never sees this step.
        let requestedServiceKey: ServiceKey | null = null;
        if (!isPrivileged) {
          if (serviceScopedRegistration) {
            const match = activeServices.find(
              (service) => service.key === requestedServiceKeyInput,
            );
            if (!match) {
              return badRequest('اختر الخدمة التي تريد الانضمام إليها');
            }
            requestedServiceKey = match.key;
          } else if (activeServices.length === 1) {
            requestedServiceKey = activeServices[0].key;
          }
        }

        // A requested class is optional, but when sent it must be a real class
        // in this church and, in a multi-service church, in the chosen service.
        // It is never written to `users.grades` or `servants_classes`: it only
        // becomes a pending request.
        const requestedClassId = typeof body.classId === 'string' ? body.classId.trim() : '';
        let requestedClass: RequestedClass | null = null;
        if (!isPrivileged && requestedClassId) {
          if (!isUuid(requestedClassId)) {
            return badRequest('الفصل المختار غير صالح');
          }
          requestedClass = await queryOne<RequestedClass>(
            `SELECT "id", "name", "grade"::text AS "grade"
             FROM "classes"
             WHERE "id" = $1 AND "churchId" = $2
               AND "deletedAt" IS NULL AND "isActive" = true
             LIMIT 1`,
            [requestedClassId, tenant.churchId],
          );
          if (!requestedClass) {
            return badRequest('الفصل المختار غير متاح في هذه الكنيسة');
          }
          if (serviceScopedRegistration && requestedServiceKey) {
            const inService = await queryOne<{ present: boolean }>(
              `SELECT EXISTS (
                 SELECT 1
                 FROM "classes" c
                 JOIN "services" s ON s."id" = c."serviceId"
                 WHERE c."id" = $1 AND s."key" = $2
               ) AS "present"`,
              [requestedClass.id, requestedServiceKey],
            );
            if (!inService?.present) {
              return badRequest('الفصل المختار لا يتبع الخدمة المحددة');
            }
          }
          if (leadershipRequestIntent && requestedClass.grade === 'general') {
            return badRequest('اختر فصلًا ابتدائيًا لطلب القيادة');
          }
        }

        // An account that already exists in this church may register for
        // ANOTHER service. A service never needs a second account (sign-in
        // resolves one account per email), so the person proves ownership with
        // the account's own password and one pending membership, plus the class
        // they picked, is added to it. Nothing else about the account changes.
        // Registering again for a service they already belong to is rejected.
        if (!isPrivileged && !roleRequest && serviceScopedRegistration && requestedServiceKey && !resolvedCode) {
          const account = await queryOne<{
            id: string;
            name: string;
            email: string;
            phone: string | null;
            password: string | null;
            role: string;
            servantRole: string | null;
            grades: string[];
            avatar: string | null;
            isActive: boolean;
          }>(
            `SELECT "id", "name", "email", "phone", "password", "role", "servantRole",
                    "grades", "avatar", "isActive"
             FROM "users" WHERE lower("email") = $1 LIMIT 1`,
            [email],
          );
          if (account) {
            // This path accepts a password, so it is throttled per account too:
            // it must never become a way around the sign-in lockouts.
            const accountLimit = await rateLimitDurable(`register-existing:${account.id}`, 5, 60 * 60);
            if (!accountLimit.allowed) return rateLimitedResponse(accountLimit.retryAfterSeconds);

            const passwordOk = account.isActive && account.password
              ? await verifyPassword(account.password, password)
              : false;
            if (!passwordOk || !samePhone(account.phone, phone)) {
              // Same generic answer as before: nothing is revealed about the account.
              return conflict('تعذر إكمال التسجيل بالبيانات المدخلة');
            }
            if (account.role === 'priest') {
              return badRequest('الكاهن لديه وصول تلقائي إلى جميع الخدمات');
            }

            const statuses = await loadUserServiceStatuses(account.id);
            const target = statuses.find((entry) => entry.key === requestedServiceKey);
            if (!target) return badRequest('الخدمة غير متاحة');
            if (target.membership?.status === 'pending') {
              return conflict('لديك طلب انضمام قيد المراجعة في هذه الخدمة');
            }
            if (target.membership?.status === 'active') {
              return conflict('أنت مسجل بالفعل في هذه الخدمة بنفس البيانات');
            }

            if (leadershipRequestIntent && !requestedClass) {
              return badRequest('اختر الفصل الذي تريد قيادته');
            }
            const servant = await queryOne<{ id: string }>(
              `SELECT "id" FROM "servants" WHERE "userId" = $1 LIMIT 1`,
              [account.id],
            );
            if (requestedClass && !servant) return serverError('تعذر ربط الطلب بسجل الخادم');

            const outcome = await createServiceMembershipRequest({
              userId: account.id,
              serviceKey: requestedServiceKey,
              role: leadershipRequestIntent ? 'class_leader' : 'servant',
              status: 'pending',
              servantId: requestedClass ? servant!.id : null,
              classId: requestedClass ? requestedClass.id : null,
              classRequestNote: leadershipRequestIntent ? null : CLASS_MEMBERSHIP_REQUEST_NOTE,
            });
            if (!outcome.ok) {
              return outcome.code === 'ALREADY_MEMBER'
                ? conflict('لديك عضوية أو طلب انضمام قائم في هذه الخدمة')
                : badRequest('الخدمة غير متاحة');
            }

            try {
              await query(
                `INSERT INTO "notifications"
                   ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
                 SELECT uuid_generate_v4(), managers."id", 'church_announcement',
                        'طلب انضمام إلى خدمة',
                        $3,
                        'service_membership', $1, '/servants',
                        $5::text || managers."id"::text,
                        now()
                 FROM (
                   SELECT DISTINCT u."id"
                   FROM "users" u
                   WHERE u."isActive" = true
                     AND u."id" <> $2
                     AND (
                       u."role" = 'priest'
                       OR EXISTS (
                         SELECT 1 FROM "user_service_memberships" m
                         JOIN "services" s ON s."id" = m."serviceId"
                         WHERE m."userId" = u."id" AND m."role" = 'admin'
                           AND m."status" = 'active' AND s."key" = $4
                       )
                     )
                 ) managers
                 ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
                [
                  outcome.membershipId,
                  account.id,
                  `يوجد طلب انضمام جديد إلى ${target.name}: ${account.name}`,
                  requestedServiceKey,
                  `service-membership-request:${outcome.membershipId}:`,
                ],
              );
            } catch (notificationError) {
              console.error('[register] service request notification failed:', notificationError instanceof Error ? notificationError.name : 'UnknownError');
            }
            try {
              await recordAudit({
                actorId: account.id,
                action: 'service_membership.requested',
                entityType: 'user_service_membership',
                entityId: outcome.membershipId,
                before: null,
                after: {
                  serviceKey: requestedServiceKey,
                  role: leadershipRequestIntent ? 'class_leader' : 'servant',
                  status: outcome.status,
                  classRequested: outcome.classRequested,
                  viaRegistration: true,
                },
                ip: requestIp(req),
              });
            } catch {
              // Auditing is best effort here; the membership request is already saved.
            }

            invalidateAccessContextCache(account.id);
            const sessionPayload = {
              sub: account.id,
              role: account.role,
              name: account.name,
              email: account.email,
              tid: tenant.churchId,
            };
            const access = await getAccessContext(sessionPayload);
            const accessToken = await signAccessToken(sessionPayload);
            const refreshToken = await issueRefreshToken(account.id);
            const res = NextResponse.json({
              message: 'تمت إضافة طلب الانضمام إلى هذه الخدمة على حسابك الحالي. بانتظار موافقة المسؤول.',
              existingAccount: true,
              user: {
                id: account.id,
                name: account.name,
                email: account.email,
                phone: account.phone,
                role: account.role,
                grades: account.grades,
                avatar: account.avatar,
                servantRole: access.servantRole,
                servantId: access.servantId,
                classIds: access.classIds,
                ledClassIds: access.ledClassIds ?? [],
                permissions: access.permissions,
                services: access.serviceScoped ? (access.availableServices ?? []) : [],
                canViewAllServices: access.allServices === true,
                selectedServiceKey: access.selectedServiceKey ?? null,
              },
              church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
            });
            const [accessName, accessValue, accessOptions] = accessCookie(accessToken);
            res.cookies.set(accessName, accessValue, accessOptions);
            const [refreshName, refreshValue, refreshOptions] = refreshCookie(
              refreshToken.token,
              refreshToken.expiresAt,
            );
            res.cookies.set(refreshName, refreshValue, refreshOptions);
            const [sessionName, sessionValue, sessionOptions] = sessionCookie(refreshToken.expiresAt);
            res.cookies.set(sessionName, sessionValue, sessionOptions);
            return applyTenantCookie(res, tenant.slug);
          }
        }

        const [existing, emailTakenGlobally] = await Promise.all([
          queryOne<{ id: string }>(
            `SELECT "id" FROM "users"
             WHERE lower("email") = $1 OR "phone" IN ($2, $3) LIMIT 1`,
            [email, phone, rawPhone],
          ),
          hasGlobalEmailMembership(email),
        ]);

        if (existing || emailTakenGlobally) {
          return conflict('تعذر إكمال التسجيل بالبيانات المدخلة');
        }

        const hashedPassword = await hashPassword(password);

        // Consume only the admin/priest code that was resolved above. Servant
        // and class-leader codes are rejected before this point.
        if (resolvedCode && (codePurpose === 'admin' || codePurpose === 'priest')) {
          const consumed = await consumeChurchRoleCode({
            codeId: resolvedCode.codeId,
            churchId: tenant.churchId,
            purpose: codePurpose,
            email,
            ip,
          });
          if (!consumed) {
            await releaseReservedCode();
            return badRequest('رمز الدعوة غير صالح أو تم استخدامه من قبل');
          }
          roleCodeId = resolvedCode.codeId;
          consumedRolePurpose = codePurpose;
        }

        // Email remains unverified. Registration does not mutate that status.
        // `grades` is intentionally empty: a pending class request must not
        // grant class scope before approval.
        const user = await queryOne<{
          id: string;
          name: string;
          email: string;
          phone: string;
          role: string;
          servantRole: string | null;
          grades: string[];
          avatar: string | null;
        }>(
          `INSERT INTO "users"
             ("id", "name", "email", "emailVerified", "isActive", "phone", "password", "role", "servantRole", "grades", "createdAt", "updatedAt")
           VALUES (uuid_generate_v4(), $1, $2, false, true, $3, $4, $5, $6, '{}'::users_grades_enum[], now(), now())
           RETURNING "id", "name", "email", "phone", "role", "servantRole", "grades", "avatar"`,
          [name, email, phone, hashedPassword, accountRole, servantRole],
        );

        if (!user) {
          await releaseReservedCode();
          return serverError('فشل إنشاء الحساب');
        }

        // Sync servant record immediately so the user appears in the servants
        // directory. No grades are passed, so no class membership is created.
        let servantRecord: { id: string; role: string } | null = null;
        let syncFailed = false;
        try {
          servantRecord = await syncServantFromUser({
            userId: user.id,
            name: user.name,
            phone: user.phone,
            email: user.email,
            role: user.role,
            servantRole: user.servantRole || undefined,
            avatar: user.avatar,
          });
        } catch (syncErr) {
          syncFailed = true;
          console.error('[register] servant sync error:', syncErr instanceof Error ? syncErr.name : 'UnknownError');
        }

        const rollbackRegistration = async () => {
          try {
            await query(
              `UPDATE "classes"
               SET "leadServantId" = NULL, "updatedAt" = now()
               WHERE "leadServantId" IN (SELECT "id" FROM "servants" WHERE "userId" = $1)`,
              [user.id],
            );
            await query(
              `DELETE FROM "class_leaders"
               WHERE "servantsId" IN (SELECT "id" FROM "servants" WHERE "userId" = $1)`,
              [user.id],
            );
            await query(
              `DELETE FROM "servants_classes"
               WHERE "servantsId" IN (SELECT "id" FROM "servants" WHERE "userId" = $1)`,
              [user.id],
            );
            await query(
              `DELETE FROM "class_leadership_requests" WHERE "userId" = $1`,
              [user.id],
            );
            await query(`DELETE FROM "servants" WHERE "userId" = $1`, [user.id]);
            await query(`DELETE FROM "users" WHERE "id" = $1`, [user.id]);
            await removeUserMembership({ churchId: tenant.churchId, userId: user.id }).catch(() => null);
          } catch (rollbackError) {
            console.error('[register] rollback error:', rollbackError instanceof Error ? rollbackError.name : 'UnknownError');
          }
        };

        if (syncFailed || !servantRecord) {
          await rollbackRegistration();
          await releaseReservedCode();
          return serverError('تعذر استكمال التسجيل. حاول مرة أخرى.');
        }

        // Bind the new account to its service. Admin codes are service-bound;
        // a legacy code (no serviceKey) belongs to Sunday school. Priests need
        // no membership, and a single-service church keeps the legacy path
        // where every account belongs to that service automatically.
        try {
          if (authorizedRole === 'admin') {
            // Admin of exactly the code's service. There is deliberately no
            // fallback to another service: if this fails the registration is
            // rolled back, so an administrator never lands in Sunday school (or
            // any other service) they were not authorised for.
            const granted = await upsertServiceMembership({
              userId: user.id,
              serviceKey: adminCodeService,
              role: 'admin',
              status: 'active',
              overwrite: false,
            });
            if (!granted && (await listActiveServices()).length > 0) {
              throw new Error('Administrator service membership was not recorded.');
            }
          } else if (!isPrivileged) {
            if (serviceScopedRegistration && requestedServiceKey) {
              // Multi-service church: the new account sees no data until a
              // manager approves its service membership.
              const created = await upsertServiceMembership({
                userId: user.id,
                serviceKey: requestedServiceKey,
                role: leadershipRequestIntent ? 'class_leader' : 'servant',
                status: 'pending',
                overwrite: false,
              });
              if (!created) {
                throw new Error('Service membership was not recorded.');
              }
            } else {
              await grantSingleActiveServiceMembership(user.id, 'servant');
            }
          }
        } catch (serviceError) {
          console.error('[register] service membership error:', serviceError instanceof Error ? serviceError.name : 'UnknownError');
          await rollbackRegistration();
          await releaseReservedCode();
          return serverError('تعذر إكمال التسجيل الآن. حاول مرة أخرى لاحقًا.');
        }

        if (requestedClass) {
          const requestKind = leadershipRequestIntent ? 'leadership' : 'membership';
          try {
            const pendingRequest = await queryOne<{ id: string }>(
              `INSERT INTO "class_leadership_requests"
                 ("id", "userId", "servantId", "classId", "status", "requestedAt", "decisionNote")
               VALUES (uuid_generate_v4(), $1, $2, $3, 'pending', now(), $4)
               ON CONFLICT ("userId", "classId") WHERE "status" = 'pending' DO NOTHING
               RETURNING "id"`,
              [
                user.id,
                servantRecord.id,
                requestedClass.id,
                requestKind === 'membership' ? CLASS_MEMBERSHIP_REQUEST_NOTE : null,
              ],
            );
            if (!pendingRequest) {
              throw new Error('Class request was not recorded.');
            }
          } catch (requestError) {
            console.error('[register] class request creation failed:', requestError instanceof Error ? requestError.name : 'UnknownError');
            await rollbackRegistration();
            await releaseReservedCode();
            return serverError('تعذر تسجيل طلب الفصل. حاول مرة أخرى.');
          }

          try {
            // In a multi-service church only priests and the administrators of
            // the requested service are notified (not every admin account).
            const notifyServiceId = serviceScopedRegistration && requestedServiceKey
              ? (await queryOne<{ id: string }>(
                  `SELECT "id" FROM "services" WHERE "key" = $1 LIMIT 1`,
                  [requestedServiceKey],
                ))?.id ?? null
              : null;
            const title = requestKind === 'membership'
              ? 'طلب انضمام خادم إلى فصل'
              : 'طلب اعتماد قائد فصل جديد';
            const notificationBody = requestKind === 'membership'
              ? `يوجد طلب جديد لانضمام خادم إلى فصل: ${user.name}`
              : `يوجد طلب جديد للانضمام كقائد فصل: ${user.name}`;
            await query(
              `INSERT INTO "notifications"
                 ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
               SELECT uuid_generate_v4(), managers."id", 'church_announcement',
                      $4,
                      $1,
                      'class_leadership_request',
                      $2,
                      '/servants?section=class-leader-requests',
                      $3 || ':' || managers."id",
                      now()
               FROM (
                 SELECT DISTINCT u."id"
                 FROM "users" u
                 LEFT JOIN "servants" s ON s."userId" = u."id"
                 WHERE u."isActive" = true
                   AND (u."role" IN ('admin', 'priest') OR s."role" IN ('مسؤول', 'أب كاهن'))
                   AND (
                     $5::uuid IS NULL
                     OR u."role" = 'priest' OR s."role" = 'أب كاهن'
                     OR EXISTS (
                       SELECT 1 FROM "user_service_memberships" m
                       WHERE m."userId" = u."id" AND m."serviceId" = $5::uuid
                         AND m."role" = 'admin' AND m."status" = 'active'
                     )
                   )
               ) managers
               ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
              [
                notificationBody,
                requestedClass.id,
                `class-request:${user.id}:${requestedClass.id}`,
                title,
                notifyServiceId,
              ],
            );
          } catch (notificationError) {
            console.error('[register] class request notification failed:', notificationError instanceof Error ? notificationError.name : 'UnknownError');
          }
        }

        try {
          await upsertUserMembership({
            churchId: tenant.churchId,
            userId: user.id,
            email: user.email,
            phone: user.phone,
            isActive: true,
          });
        } catch (membershipError) {
          // Login resolves the church from this index, so an account created
          // without it would be unusable. Roll the registration back instead of
          // leaving a half-provisioned member behind.
          console.error('[register] membership sync error:', membershipError instanceof Error ? membershipError.name : 'UnknownError');
          await rollbackRegistration();
          await releaseReservedCode();
          return serverError('تعذر إكمال التسجيل الآن. حاول مرة أخرى لاحقًا.');
        }
        // The account and platform membership now exist, so this use is
        // committed and a later failure must not release it.
        consumedRolePurpose = null;
        roleCodeId = null; invalidateAccessContextCache(user.id);

        // Requested administrator/priest role: the account above is an ordinary
        // servant. The request goes to the church priests (or the Super Admin when
        // there is none); nothing is granted until one of them approves it.
        let roleRequestState: 'pending' | 'failed' | null = null;
        let reviewer: 'priest' | 'super_admin' = 'super_admin';
        if (roleRequest) {
          try {
            const created = await createRoleRequest({
              churchId: tenant.churchId,
              tenantUserId: user.id,
              applicantName: user.name,
              applicantEmail: user.email,
              requestedRole: roleRequest,
              serviceKey: roleRequest === 'admin' ? (requestedServiceKey ?? DEFAULT_SERVICE_KEY) : null,
            });
            roleRequestState = created.ok ? 'pending' : 'failed';
            if (created.ok) {
              reviewer = await notifyRoleRequestReviewers({
                churchId: tenant.churchId,
                churchName: tenant.name,
                requestId: created.id,
                applicantId: user.id,
                applicantName: user.name,
                requestedRole: roleRequest,
              });
            }
          } catch (roleRequestError) {
            roleRequestState = 'failed';
            console.error('[register] role request failed:', roleRequestError instanceof Error ? roleRequestError.name : 'UnknownError');
          }
        }

        const payload = {
          sub: user.id,
          role: user.role,
          name: user.name,
          email: user.email,
          tid: tenant.churchId,
        };
        const access = await getAccessContext(payload);
        const accessToken = await signAccessToken(payload);
        const refreshToken = await issueRefreshToken(user.id);
        const res = NextResponse.json({
          roleRequest: roleRequestState,
          message: roleRequestState === 'pending' && reviewer === 'priest'
            ? 'تم إنشاء حسابك كخادم، وتم إرسال طلب الدور إلى أب كاهن الكنيسة للموافقة عليه.'
            : roleRequestState === 'pending'
            ? 'تم إنشاء حسابك كخادم، وتم إرسال طلب الدور إلى المشرف العام للموافقة عليه.'
            : roleRequestState === 'failed'
              ? 'تم إنشاء حسابك كخادم، لكن تعذر إرسال طلب الدور. أعد الطلب من حسابك لاحقًا.'
              : serviceScopedRegistration
            ? 'تم إنشاء الحساب. طلب الانضمام إلى الخدمة بانتظار موافقة المسؤول.'
            : requestedClass
              ? leadershipRequestIntent
                ? 'تم تسجيلك، وسيؤكد المسؤول طلب قيادة الفصل.'
                : 'تم تسجيلك، وسيؤكد المسؤول فصلك.'
              : 'تم إنشاء الحساب وتسجيل الدخول بنجاح',
          user: {
            ...user,
            servantRole: access.servantRole,
            servantId: access.servantId,
            classIds: access.classIds,
            ledClassIds: access.ledClassIds ?? [],
            permissions: access.permissions,
            services: access.serviceScoped ? (access.availableServices ?? []) : [],
            canViewAllServices: access.allServices === true,
            selectedServiceKey: access.selectedServiceKey ?? null,
          },
          church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
        });

        const [accessName, accessValue, accessOptions] = accessCookie(accessToken);
        res.cookies.set(accessName, accessValue, accessOptions);
        const [refreshName, refreshValue, refreshOptions] = refreshCookie(
          refreshToken.token,
          refreshToken.expiresAt,
        );
        res.cookies.set(refreshName, refreshValue, refreshOptions);
        const [sessionName, sessionValue, sessionOptions] = sessionCookie(refreshToken.expiresAt);
        res.cookies.set(sessionName, sessionValue, sessionOptions);

        return applyTenantCookie(res, tenant.slug);
      } catch (error: unknown) {
        await releaseReservedCode();
        console.error('Registration error:', error instanceof Error ? error.name : 'UnknownError');
        return serverError('حدث خطأ أثناء إنشاء الحساب');
      }
    },
    { ignoreCookie: Boolean(rawChurchCode) },
  );
}
