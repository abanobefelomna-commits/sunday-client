import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { query, queryOne } from '@/src/server/db';
import {
  getAuthUser,
  getAccessContext,
  invalidateAccessContextCache,
  jsonResponse,
  badRequest,
  conflict,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { recordAudit, requestIp } from '@/src/server/audit';
import { isUuid } from '@/src/server/validation';
import {
  getRequestIp,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { CLASS_MEMBERSHIP_REQUEST_NOTE } from '@/src/server/class-requests';
import { ensureDefaultClasses } from '@/src/server/classes';
import {
  DEFAULT_SERVICE_KEY,
  createServiceMembershipRequest,
  hasServicesSchema,
  isServiceKey,
  isServiceMembershipRole,
  loadUserServiceStatuses,
  type ServiceKey,
  type ServiceMembershipRole,
} from '@/src/server/services';
import {
  consumeChurchRoleCode,
  releaseChurchRoleCode,
} from '@/src/server/platform/church-code-redemption';
import { resolveRegistrationCode } from '@/src/server/platform/registration-codes';
import { createRoleRequest, roleRequestsSupported } from '@/src/server/platform/role-requests';
import { notifyRoleRequestReviewers } from '@/src/server/role-request-routing';

/**
 * Join another service with the account that is already signed in.
 *
 * A new service never creates a new account: it adds one membership (same
 * `userId`) whose role and status are independent from every other service.
 *
 *  - Priests already reach every service, so they cannot (and need not) join.
 *  - Servants and class leaders create a `pending` membership that a manager of
 *    that service must approve. They may name a class, which must belong to the
 *    chosen service.
 *  - Administrators must present a valid, unexpired, single-use administrator
 *    code issued for this church *and this service*. Being an administrator
 *    elsewhere grants nothing here.
 *
 * The client's `serviceKey`, `role`, `classId` and `churchCode` are all
 * re-validated here; nothing from the browser is trusted.
 */

interface ClassDirectoryRow {
  id: string;
  name: string;
  grade: string;
  serviceKey: ServiceKey;
}

async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);

    if (!(await hasServicesSchema())) {
      return jsonResponse({ schemaReady: false, services: [], classes: [], hasAllServices: false });
    }

    try {
      await ensureDefaultClasses();
    } catch {
      // Listing classes is best effort; joining without a class stays possible.
    }

    const [services, classes] = await Promise.all([
      loadUserServiceStatuses(access.userId),
      query<ClassDirectoryRow>(
        `SELECT c."id", c."name", c."grade"::text AS "grade", s."key" AS "serviceKey"
         FROM "classes" c
         JOIN "services" s
           ON s."id" = COALESCE(
                c."serviceId",
                (SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1)
              )
         WHERE c."deletedAt" IS NULL AND c."isActive" = true AND s."isActive" = true
         ORDER BY s."sortOrder" ASC, c."sortOrder" ASC, c."name" ASC`,
      ),
    ]);

    return jsonResponse({
      schemaReady: true,
      hasAllServices: access.allServices === true,
      services: services.map((service) => ({
        key: service.key,
        name: service.name,
        membership: service.membership,
      })),
      classes,
    });
  } catch (error) {
    console.error('List joinable services failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل الخدمات المتاحة');
  }
}

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  let reservedCode: { codeId: string; churchId: string } | null = null;
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);

    // Priests own every service already: no duplicate membership, no new rows.
    if (access.allServices === true) {
      return badRequest('الكاهن لديه وصول تلقائي إلى جميع الخدمات');
    }

    const limit = await rateLimitDurable(`service-join:${access.userId}`, 10, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    if (!(await hasServicesSchema())) {
      return badRequest('خدمات الكنيسة غير مهيأة بعد');
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return badRequest('بيانات الطلب غير صالحة');

    const serviceKey = typeof body.serviceKey === 'string' ? body.serviceKey.trim().toLowerCase() : '';
    if (!isServiceKey(serviceKey)) return badRequest('اختر الخدمة التي تريد الانضمام إليها');
    if (!isServiceMembershipRole(body.role)) return badRequest('اختر دورك في هذه الخدمة');
    const role: ServiceMembershipRole = body.role;

    const { churchId } = requireTenantContext();

    // The account must be a real, active account of this church.
    const account = await queryOne<{ id: string; role: string; name: string }>(
      `SELECT "id", "role", "name" FROM "users" WHERE "id" = $1 AND "isActive" = true LIMIT 1`,
      [access.userId],
    );
    if (!account) return forbidden();

    // Never silently overwrite a live membership: report it plainly.
    const statuses = await loadUserServiceStatuses(access.userId);
    const target = statuses.find((entry) => entry.key === serviceKey);
    if (!target) return badRequest('الخدمة غير متاحة');
    if (target.membership?.status === 'pending') {
      return conflict('لديك طلب انضمام قيد المراجعة في هذه الخدمة');
    }
    if (target.membership?.status === 'active' && role !== 'admin') {
      return conflict('أنت عضو بالفعل في هذه الخدمة');
    }
    if (target.membership?.status === 'active' && target.membership.role === 'admin') {
      return conflict('أنت مسؤول بالفعل في هذه الخدمة');
    }

    // ---- Class (optional for servants, required for class leaders) ----------
    const classIdInput = typeof body.classId === 'string' ? body.classId.trim() : '';
    let classId: string | null = null;
    if (role === 'admin') {
      if (classIdInput) return badRequest('المسؤول لا يحتاج إلى اختيار فصل');
    } else if (classIdInput) {
      if (!isUuid(classIdInput)) return badRequest('الفصل المختار غير صالح');
      const klass = await queryOne<{ id: string; grade: string }>(
        `SELECT c."id", c."grade"::text AS "grade"
         FROM "classes" c
         JOIN "services" s ON s."key" = $3
         WHERE c."id" = $1 AND c."churchId" = $2
           AND c."deletedAt" IS NULL AND c."isActive" = true
           AND COALESCE(
                 c."serviceId",
                 (SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1)
               ) = s."id"
         LIMIT 1`,
        [classIdInput, churchId, serviceKey],
      );
      if (!klass) return badRequest('الفصل المختار لا يتبع هذه الخدمة');
      if (role === 'class_leader' && klass.grade === 'general') {
        return badRequest('اختر فصلًا لطلب القيادة');
      }
      classId = klass.id;
    }
    if (role === 'class_leader' && !classId) {
      return badRequest('اختر الفصل الذي تريد قيادته');
    }

    const servant = await queryOne<{ id: string }>(
      `SELECT "id" FROM "servants" WHERE "userId" = $1 LIMIT 1`,
      [access.userId],
    );
    if (classId && !servant) return serverError('تعذر ربط الطلب بسجل الخادم');

    // ---- Administrator: needs a code issued for exactly this service --------
    if (role === 'admin') {
      const rawCode = typeof body.churchCode === 'string' ? body.churchCode.trim() : '';

      // No code: ask the Super Admin instead. The account stays exactly what it
      // is now (nothing is granted, no membership changes) until the request is
      // approved there.
      if (!rawCode) {
        if (!(await roleRequestsSupported())) {
          return serverError('طلبات الأدوار غير متاحة حاليًا. حاول لاحقًا.');
        }
        const tenant = requireTenantContext();
        const created = await createRoleRequest({
          churchId,
          tenantUserId: access.userId,
          applicantName: account.name,
          applicantEmail: user.email ?? null,
          requestedRole: 'admin',
          serviceKey,
        });
        if (!created.ok) return serverError('تعذر إرسال طلب الدور الآن');
        const reviewer = await notifyRoleRequestReviewers({
          churchId,
          churchName: tenant.name,
          requestId: created.id,
          applicantId: access.userId,
          applicantName: account.name,
          requestedRole: 'admin',
        });
        if (created.created) {
          await recordAudit({
            actorId: access.userId,
            action: 'role_request.created',
            entityType: 'role_request',
            entityId: created.id,
            before: null,
            after: { serviceKey, role: 'admin' },
            ip: requestIp(req),
          });
        }
        return jsonResponse({
          success: true,
          roleRequest: 'pending',
          message: reviewer === 'priest'
            ? 'تم إرسال طلب المسؤول إلى أب كاهن الكنيسة. ستبقى خادمًا إلى أن تتم الموافقة.'
            : 'تم إرسال طلب المسؤول إلى المشرف العام. ستبقى خادمًا إلى أن تتم الموافقة.',
        });
      }
      if (rawCode.length > 64) return badRequest('أدخل رمز المسؤول الخاص بهذه الخدمة');
      let resolved;
      try {
        resolved = await resolveRegistrationCode(rawCode);
      } catch {
        return serverError('تعذر التحقق من الرمز الآن. حاول مرة أخرى لاحقًا.');
      }
      if (!resolved || resolved.purpose !== 'admin' || resolved.churchId !== churchId) {
        return badRequest('رمز المسؤول غير صالح أو منتهي الصلاحية أو تم استخدامه');
      }
      const codeService: ServiceKey = isServiceKey(resolved.serviceKey)
        ? resolved.serviceKey
        : DEFAULT_SERVICE_KEY;
      if (codeService !== serviceKey) {
        return badRequest('رمز المسؤول مخصص لخدمة أخرى');
      }
      const consumed = await consumeChurchRoleCode({
        codeId: resolved.codeId,
        churchId,
        purpose: 'admin',
        email: user.email ?? null,
        ip: getRequestIp(req),
      });
      if (!consumed) return badRequest('رمز المسؤول غير صالح أو تم استخدامه من قبل');
      reservedCode = { codeId: resolved.codeId, churchId };
    }

    const outcome = await createServiceMembershipRequest({
      userId: access.userId,
      serviceKey,
      role,
      status: role === 'admin' ? 'active' : 'pending',
      servantId: classId ? servant!.id : null,
      classId,
      classRequestNote: role === 'servant' ? CLASS_MEMBERSHIP_REQUEST_NOTE : null,
    });

    if (!outcome.ok) {
      if (reservedCode) {
        await releaseChurchRoleCode({ ...reservedCode, purpose: 'admin' });
        reservedCode = null;
      }
      if (outcome.code === 'ALREADY_MEMBER') {
        return conflict('لديك عضوية أو طلب انضمام قائم في هذه الخدمة');
      }
      return badRequest('الخدمة غير متاحة');
    }
    // The membership now exists: the code use is committed.
    reservedCode = null;

    if (role === 'admin' && account.role !== 'admin' && account.role !== 'priest') {
      try {
        await query(
          `UPDATE "users" SET "role" = 'admin', "updatedAt" = now()
           WHERE "id" = $1 AND "role" NOT IN ('admin', 'priest')`,
          [access.userId],
        );
      } catch (promoteError) {
        console.error('[service-join] account role sync failed:', promoteError instanceof Error ? promoteError.name : 'UnknownError');
      }
    }

    if (outcome.status === 'pending') {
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
            access.userId,
            `يوجد طلب انضمام جديد إلى ${target.name}: ${account.name}`,
            serviceKey,
            `service-membership-request:${outcome.membershipId}:`,
          ],
        );
      } catch (notificationError) {
        console.error('[service-join] notification failed:', notificationError instanceof Error ? notificationError.name : 'UnknownError');
      }
    }

    invalidateAccessContextCache(access.userId);

    await recordAudit({
      actorId: access.userId,
      action: role === 'admin' ? 'service_membership.admin_joined' : 'service_membership.requested',
      entityType: 'user_service_membership',
      entityId: outcome.membershipId,
      before: null,
      after: { serviceKey, role, status: outcome.status, classRequested: outcome.classRequested },
      ip: requestIp(req),
    });

    return jsonResponse({
      success: true,
      membershipId: outcome.membershipId,
      status: outcome.status,
      message:
        outcome.status === 'active'
          ? 'تم تسجيلك مسؤولًا في هذه الخدمة'
          : 'تم إرسال طلب الانضمام وسيراجعه المسؤول',
    });
  } catch (error) {
    if (reservedCode) {
      await releaseChurchRoleCode({ ...reservedCode, purpose: 'admin' }).catch(() => undefined);
    }
    console.error('Join service failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر إرسال طلب الانضمام الآن');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
