import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { query, queryOne } from '@/src/server/db';
import {
  getAuthUser,
  getAccessContext,
  invalidateAccessContextCache,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { recordAudit, requestIp } from '@/src/server/audit';
import { isUuid } from '@/src/server/validation';
import { requireSameOrigin } from '@/src/server/security';
import { hasServicesSchema, type ServiceKey } from '@/src/server/services';
import { canDecideServiceMembership, canReviewMembershipRequests } from '@/src/server/access';

type PendingMembership = {
  id: string;
  userId: string;
  memberName: string;
  email: string | null;
  phone: string | null;
  role: string;
  serviceId: string;
  serviceKey: ServiceKey;
  serviceName: string;
  requestedAt: Date;
};

// Account-level role alone is not enough in a multi-service church: the
// reviewer must administer the selected service (see access.ts).
const canManageMembership = canReviewMembershipRequests;

/**
 * Pending service memberships.
 *
 * Registration in a multi-service church creates a pending membership instead
 * of granting access. A church administrator (or a service administrator for
 * the services it administers) approves or rejects it here. Priests keep
 * church-wide visibility and may decide any pending membership.
 */
async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageMembership(access)) return forbidden();

    if (!(await hasServicesSchema())) {
      return jsonResponse({ data: [], schemaReady: false });
    }

    const scopeServiceIds =
      access.serviceScoped && !access.allServices ? access.adminServiceIds ?? [] : null;

    const requests = await query<PendingMembership>(
      `SELECT m."id", m."userId", u."name" AS "memberName",
              u."email", u."phone", m."role",
              m."serviceId", s."key" AS "serviceKey", s."name" AS "serviceName",
              m."createdAt" AS "requestedAt"
       FROM "user_service_memberships" m
       JOIN "users" u ON u."id" = m."userId"
       JOIN "services" s ON s."id" = m."serviceId"
       WHERE m."status" = 'pending'
         AND s."isActive" = true
         AND u."isActive" = true
         AND ($1::uuid[] IS NULL OR m."serviceId" = ANY($1::uuid[]))
       ORDER BY m."createdAt" ASC`,
      [scopeServiceIds],
    );

    return jsonResponse({
      data: requests.map(({ serviceId, serviceKey, serviceName, ...request }) => ({
        ...request,
        service: { id: serviceId, key: serviceKey, name: serviceName },
      })),
      schemaReady: true,
    });
  } catch (error) {
    console.error('List service membership requests failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب طلبات الانضمام إلى الخدمة');
  }
}

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageMembership(access)) return forbidden();

    if (!(await hasServicesSchema())) {
      return badRequest('خدمات الكنيسة غير مهيأة بعد');
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return badRequest('بيانات الطلب غير صالحة');
    const action = body.action;
    if (action !== 'approve' && action !== 'reject') {
      return badRequest('الإجراء غير صالح');
    }
    if (!isUuid(body.membershipId)) return badRequest('معرّف الطلب غير صالح');

    requireTenantContext();
    const candidate = await queryOne<{
      id: string;
      userId: string;
      serviceId: string;
      role: string;
      status: string;
    }>(
      `SELECT m."id", m."userId", m."serviceId", m."role", m."status"
       FROM "user_service_memberships" m
       JOIN "services" s ON s."id" = m."serviceId"
       WHERE m."id" = $1 AND m."status" = 'pending'
         AND s."isActive" = true
       LIMIT 1`,
      [body.membershipId],
    );
    if (!candidate) return notFound('الطلب غير موجود أو تمت مراجعته مسبقًا');

    // A request of a service this account does not administer is invisible:
    // it is reported exactly like a missing request.
    if (
      access.serviceScoped &&
      !access.allServices &&
      !(access.adminServiceIds ?? []).includes(candidate.serviceId)
    ) {
      return notFound('الطلب غير موجود أو تمت مراجعته مسبقًا');
    }
    if (candidate.userId === access.userId) {
      return forbidden('لا يمكنك البت في طلب انضمامك بنفسك');
    }
    if (!canDecideServiceMembership(access, candidate)) {
      return forbidden('لا تملك صلاحية إدارة هذه الخدمة');
    }

    const status = action === 'approve' ? 'active' : 'rejected';
    const updated = await queryOne<{ id: string; userId: string; serviceId: string }>(
      `UPDATE "user_service_memberships"
       SET "status" = $2, "decidedBy" = $3, "decidedAt" = now()
       WHERE "id" = $1 AND "status" = 'pending'
       RETURNING "id", "userId", "serviceId"`,
      [candidate.id, status, access.userId],
    );
    if (!updated) return notFound('الطلب غير موجود أو تمت مراجعته مسبقًا');
    invalidateAccessContextCache(updated.userId);

    try {
      const title = action === 'approve'
        ? 'تم اعتماد الانضمام إلى الخدمة'
        : 'تم تحديث طلب الانضمام إلى الخدمة';
      const bodyText = action === 'approve'
        ? 'تم اعتماد طلبك وأصبحت عضوًا في الخدمة المحددة.'
        : 'لم تتم الموافقة على طلب الانضمام إلى الخدمة.';
      await query(
        `INSERT INTO "notifications"
           ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
         VALUES (uuid_generate_v4(), $1, 'church_announcement', $2, $3,
                 'service_membership', $4, '/servants', $5, now())
         ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
        [
          updated.userId,
          title,
          bodyText,
          updated.id,
          `service-membership-result:${updated.id}`,
        ],
      );
    } catch (notificationError) {
      console.error('[service-memberships] notification failed:', notificationError instanceof Error ? notificationError.name : 'UnknownError');
    }

    await recordAudit({
      actorId: access.userId,
      action: action === 'approve'
        ? 'service_membership.approved'
        : 'service_membership.rejected',
      entityType: 'user_service_membership',
      entityId: updated.id,
      before: { status: 'pending', serviceId: updated.serviceId, role: candidate.role },
      after: { status, serviceId: updated.serviceId, role: candidate.role },
      ip: requestIp(req),
    });

    return jsonResponse({ success: true, status, membershipId: updated.id });
  } catch (error) {
    console.error('Manage service membership request failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحديث طلب الانضمام إلى الخدمة');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
