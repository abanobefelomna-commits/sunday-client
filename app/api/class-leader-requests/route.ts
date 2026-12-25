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
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { recordAudit, requestIp } from '@/src/server/audit';
import { isUuid } from '@/src/server/validation';
import { requireSameOrigin } from '@/src/server/security';
import {
  canReviewMembershipRequests,
  isServiceScopedAccess,
  type AccessContext,
} from '@/src/server/access';
import { loadServiceClassIds } from '@/src/server/services';
import {
  CLASS_MEMBERSHIP_REQUEST_NOTE,
  classRequestKind,
  type ClassRequestKind,
} from '@/src/server/class-requests';

// The account role is global, so in a multi-service church the reviewer must
// also administer the selected service (an admin of service A is only a
// servant in service B and cannot decide requests there).
const canManageMembership = canReviewMembershipRequests;

/**
 * Classes whose requests this reviewer may even SEE. `null` = every class
 * (priests, legacy and single-service churches). In a multi-service church it
 * is the selected-service classes intersected with the classes of services the
 * account administers, so a request of another service is never listed to,
 * counted for or decidable by an administrator of a different service.
 */
async function reviewableClassIds(access: AccessContext): Promise<string[] | null> {
  if (!isServiceScopedAccess(access)) return null;
  const administered = new Set(await loadServiceClassIds(access.adminServiceIds ?? []));
  return access.classIds.filter((id) => administered.has(id));
}

async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageMembership(access)) return forbidden();

    const { churchId } = requireTenantContext();
    const classScope = await reviewableClassIds(access);
    const requests = await query<{
      id: string;
      userId: string;
      memberName: string;
      servantId: string;
      classId: string;
      className: string;
      requestedAt: Date;
      decisionNote: string | null;
    }>(
      `SELECT r."id", r."userId", u."name" AS "memberName", r."servantId",
              r."classId", c."name" AS "className", r."requestedAt", r."decisionNote"
       FROM "class_leadership_requests" r
       JOIN "users" u ON u."id" = r."userId"
       JOIN "servants" s ON s."id" = r."servantId"
       JOIN "classes" c ON c."id" = r."classId"
       WHERE r."status" = 'pending'
         AND c."churchId" = $1 AND c."deletedAt" IS NULL
         AND ($2::uuid[] IS NULL OR c."id" = ANY($2::uuid[]))
       ORDER BY r."requestedAt" ASC`,
      [churchId, classScope],
    );
    return jsonResponse({
      data: requests.map(({ decisionNote, ...request }) => ({
        ...request,
        kind: classRequestKind(decisionNote),
      })),
    });
  } catch (error) {
    console.error('List class leadership requests failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب طلبات قيادة الفصول');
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
    const { churchId } = requireTenantContext();
    const classScope = await reviewableClassIds(access);

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return badRequest('بيانات الطلب غير صالحة');
    const action = body.action;

    if (action === 'approve' || action === 'reject') {
      if (!isUuid(body.requestId)) return badRequest('معرّف الطلب غير صالح');

      const candidate = await queryOne<{
        id: string;
        userId: string;
        servantId: string;
        classId: string;
        decisionNote: string | null;
      }>(
        `SELECT r."id", r."userId", r."servantId", r."classId", r."decisionNote"
         FROM "class_leadership_requests" r
         JOIN "classes" c ON c."id" = r."classId"
         WHERE r."id" = $1 AND r."status" = 'pending'
           AND c."churchId" = $2 AND c."deletedAt" IS NULL
         LIMIT 1`,
        [body.requestId, churchId],
      );
      if (!candidate) return notFound('الطلب غير موجود أو تمت مراجعته مسبقًا');
      if (classScope !== null && !classScope.includes(candidate.classId)) {
        // Indistinguishable from a missing request: other services' requests
        // are not even acknowledged to exist.
        return notFound('الطلب غير موجود أو تمت مراجعته مسبقًا');
      }
      if (candidate.userId === access.userId) {
        return forbidden('لا يمكنك البت في طلبك بنفسك');
      }
      const kind = classRequestKind(candidate.decisionNote);

      // In a multi-service church a class (membership or leadership) can only
      // be granted to an account whose membership in that class's service is
      // already approved. Being active in another service, or having a pending
      // or rejected one here, never lets a class request bypass the service
      // approval. Legacy / single-service churches are unchanged.
      if (action === 'approve' && access.serviceScoped === true) {
        const serviceMember = await queryOne<{ active: boolean }>(
          `SELECT EXISTS (
             SELECT 1
             FROM "classes" c
             JOIN "user_service_memberships" m
               ON m."serviceId" = COALESCE(
                    c."serviceId",
                    (SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1)
                  )
             WHERE c."id" = $1 AND m."userId" = $2 AND m."status" = 'active'
           ) AS "active"`,
          [candidate.classId, candidate.userId],
        );
        if (!serviceMember?.active) {
          return conflict(
            'اعتمد عضوية الخادم في خدمة هذا الفصل أولًا ثم أعد المحاولة',
            'SERVICE_MEMBERSHIP_REQUIRED',
          );
        }
      }

      if (action === 'reject') {
        const request = await queryOne<{ id: string; userId: string; classId: string }>(
          `UPDATE "class_leadership_requests" r
           SET "status" = 'rejected', "reviewedAt" = now(), "reviewedBy" = $3
           FROM "classes" c
           WHERE r."id" = $1 AND r."status" = 'pending'
             AND c."id" = r."classId" AND c."churchId" = $2 AND c."deletedAt" IS NULL
           RETURNING r."id", r."userId", r."classId"`,
          [body.requestId, churchId, access.userId],
        );
        if (!request) return notFound('الطلب غير موجود أو تمت مراجعته مسبقًا');
        await notifyApplicant(request.userId, request.id, request.id, false, kind);
        await recordAudit({
          actorId: access.userId,
          action: 'class_leadership_request.rejected',
          entityType: 'class_leadership_request',
          entityId: request.id,
          before: { status: 'pending', classId: request.classId, kind },
          after: { status: 'rejected', classId: request.classId, kind },
          ip: requestIp(req),
        });
        return jsonResponse({ success: true, status: 'rejected', kind });
      }

      if (kind === 'membership') {
        // Approving a membership request grants the class membership only. It
        // never adds the servant to `class_leaders` or fills `leadServantId`.
        const request = await queryOne<{
          id: string;
          userId: string;
          servantId: string;
          classId: string;
        }>(
          `WITH candidate AS MATERIALIZED (
             SELECT r."id", r."userId", r."servantId", r."classId"
             FROM "class_leadership_requests" r
             JOIN "classes" c ON c."id" = r."classId"
             JOIN "servants" s ON s."id" = r."servantId"
             JOIN "users" u ON u."id" = r."userId"
             WHERE r."id" = $1 AND r."status" = 'pending'
               AND r."decisionNote" = $4
               AND c."churchId" = $2 AND c."deletedAt" IS NULL AND c."isActive" = true
               AND u."role" = 'servant' AND u."isActive" = true
               AND s."role" NOT IN ('مسؤول', 'أب كاهن')
             FOR UPDATE OF r, c, s
           ),
           membership AS (
             INSERT INTO "servants_classes" ("servantsId", "classesId")
             SELECT "servantId", "classId" FROM candidate
             ON CONFLICT DO NOTHING
             RETURNING "servantsId"
           ),
           completed AS (
             UPDATE "class_leadership_requests" r
             SET "status" = 'approved', "reviewedAt" = now(), "reviewedBy" = $3
             FROM candidate
             WHERE r."id" = candidate."id"
             RETURNING r."id", r."userId", r."servantId", r."classId"
           )
           SELECT "id", "userId", "servantId", "classId" FROM completed`,
          [body.requestId, churchId, access.userId, CLASS_MEMBERSHIP_REQUEST_NOTE],
        );
        if (!request) return notFound('الطلب غير موجود أو تعذر اعتماد الفصل');
        invalidateAccessContextCache(request.userId);
        await notifyApplicant(request.userId, request.id, request.id, true, kind);
        await recordAudit({
          actorId: access.userId,
          action: 'class_membership_request.approved',
          entityType: 'class_leadership_request',
          entityId: request.id,
          before: { status: 'pending', classId: request.classId, kind },
          after: { status: 'approved', classId: request.classId, servantId: request.servantId, kind },
          ip: requestIp(req),
        });
        return jsonResponse({ success: true, status: 'approved', classId: request.classId, kind });
      }

      const request = await queryOne<{ id: string; userId: string; servantId: string; classId: string }>(
        `WITH candidate AS MATERIALIZED (
           SELECT r."id", r."userId", r."servantId", r."classId"
           FROM "class_leadership_requests" r
           JOIN "classes" c ON c."id" = r."classId"
           JOIN "servants" s ON s."id" = r."servantId"
           JOIN "users" u ON u."id" = r."userId"
           WHERE r."id" = $1 AND r."status" = 'pending'
             AND COALESCE(r."decisionNote", '') <> $4
             AND c."churchId" = $2 AND c."deletedAt" IS NULL AND c."isActive" = true AND c."grade"::text <> 'general'
             AND u."role" = 'servant' AND u."isActive" = true
             AND s."role" NOT IN ('مسؤول', 'أب كاهن')
           FOR UPDATE OF r, c, s
         ),
         membership AS (
           INSERT INTO "servants_classes" ("servantsId", "classesId")
           SELECT "servantId", "classId" FROM candidate
           ON CONFLICT DO NOTHING
           RETURNING "servantsId"
         ),
         leader AS (
           INSERT INTO "class_leaders" ("classId", "servantsId", "assignedBy")
           SELECT "classId", "servantId", $3 FROM candidate
           ON CONFLICT ("classId", "servantsId")
           DO UPDATE SET "assignedBy" = EXCLUDED."assignedBy"
           RETURNING "classId", "servantsId"
         ),
         primary_leader AS (
           UPDATE "classes" c
           SET "leadServantId" = leader."servantsId", "updatedAt" = now()
           FROM leader
           WHERE c."id" = leader."classId" AND c."leadServantId" IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM "classes" existing
               WHERE existing."leadServantId" = leader."servantsId"
                 AND existing."id" <> c."id"
             )
           RETURNING c."id"
         ),
         completed AS (
           UPDATE "class_leadership_requests" r
           SET "status" = 'approved', "reviewedAt" = now(), "reviewedBy" = $3
           FROM candidate, leader
           WHERE r."id" = candidate."id"
           RETURNING r."id", r."userId", r."servantId", r."classId"
         )
         SELECT "id", "userId", "servantId", "classId" FROM completed`,
        [body.requestId, churchId, access.userId, CLASS_MEMBERSHIP_REQUEST_NOTE],
      );
      if (!request) return notFound('الطلب غير موجود أو تعذر اعتماد الفصل');
      invalidateAccessContextCache(request.userId);
      await notifyApplicant(request.userId, request.id, request.id, true, kind);
      await recordAudit({
        actorId: access.userId,
        action: 'class_leadership_request.approved',
        entityType: 'class_leadership_request',
        entityId: request.id,
        before: { status: 'pending', classId: request.classId, kind },
        after: { status: 'approved', classId: request.classId, servantId: request.servantId, kind },
        ip: requestIp(req),
      });
      return jsonResponse({ success: true, status: 'approved', classId: request.classId, kind });
    }

    if (action === 'promote' || action === 'demote') {
      if (!isUuid(body.servantId) || !isUuid(body.classId)) {
        return badRequest('معرّف الخادم أو الفصل غير صالح');
      }
      if (body.servantId === access.servantId) {
        return forbidden('لا يمكنك تغيير صفتك القيادية بنفسك');
      }

      const target = await queryOne<{
        userId: string | null;
        servantId: string;
        classId: string;
        className: string;
        memberName: string;
        role: string;
        isLeader: boolean;
      }>(
        `SELECT s."userId", s."id" AS "servantId", c."id" AS "classId", c."name" AS "className",
                s."name" AS "memberName", s."role"::text AS "role",
                EXISTS (SELECT 1 FROM "class_leaders" cl
                        WHERE cl."classId" = c."id" AND cl."servantsId" = s."id") AS "isLeader"
         FROM "servants" s
         JOIN "servants_classes" sc ON sc."servantsId" = s."id"
         JOIN "classes" c ON c."id" = sc."classesId"
         LEFT JOIN "users" u ON u."id" = s."userId"
         WHERE s."id" = $1 AND c."id" = $2 AND c."churchId" = $3
           AND c."deletedAt" IS NULL AND c."isActive" = true
           AND ($4 <> 'promote' OR c."grade"::text <> 'general')
           AND ($5::uuid[] IS NULL OR c."id" = ANY($5::uuid[]))
           AND (u."role" IS NULL OR u."role" = 'servant')
           AND s."role" NOT IN ('مسؤول', 'أب كاهن')
         LIMIT 1`,
        [body.servantId, body.classId, churchId, action, classScope],
      );
      if (!target) return notFound('الخادم أو الفصل غير موجود');

      if (action === 'promote') {
        const promoted = await queryOne<{ classId: string }>(
          `WITH member AS (
             INSERT INTO "class_leaders" ("classId", "servantsId", "assignedBy")
             SELECT c."id", s."id", $4
             FROM "classes" c
             JOIN "servants" s ON s."id" = $1
             WHERE c."id" = $2 AND c."churchId" = $3 AND c."deletedAt" IS NULL
             ON CONFLICT ("classId", "servantsId")
             DO UPDATE SET "assignedBy" = EXCLUDED."assignedBy"
             RETURNING "classId", "servantsId"
           ),
           class_membership AS (
             INSERT INTO "servants_classes" ("servantsId", "classesId")
             SELECT "servantsId", "classId" FROM member
             ON CONFLICT DO NOTHING
             RETURNING "classesId"
           ),
           primary_leader AS (
             UPDATE "classes" c SET "leadServantId" = member."servantsId", "updatedAt" = now()
             FROM member
             WHERE c."id" = member."classId" AND c."leadServantId" IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM "classes" existing
                 WHERE existing."leadServantId" = member."servantsId"
                   AND existing."id" <> c."id"
               )
             RETURNING c."id"
           )
           SELECT "classId" FROM member`,
          [target.servantId, target.classId, churchId, access.userId],
        );
        if (!promoted) return notFound('تعذر تعيين قائد الفصل');
      } else {
        const removed = await queryOne<{ classId: string; servantId: string }>(
          `WITH removed AS (
             DELETE FROM "class_leaders"
             WHERE "classId" = $1 AND "servantsId" = $2
             RETURNING "classId", "servantsId"
           ),
           primary_leader AS (
             UPDATE "classes" c SET "leadServantId" = NULL, "updatedAt" = now()
             FROM removed
             WHERE c."id" = removed."classId" AND c."leadServantId" = removed."servantsId"
             RETURNING c."id"
           )
           SELECT "classId", "servantsId" AS "servantId" FROM removed`,
          [target.classId, target.servantId],
        );
        if (!removed) return notFound('الخادم ليس قائدًا لهذا الفصل');
      }

      const isLeader = action === 'promote';
      if (target.userId) invalidateAccessContextCache(target.userId);
      await recordAudit({
        actorId: access.userId,
        action: isLeader ? 'class_leader.promoted' : 'class_leader.demoted',
        entityType: 'class_leader_assignment',
        entityId: target.classId,
        before: { classId: target.classId, servantId: target.servantId, isLeader: target.isLeader },
        after: { classId: target.classId, servantId: target.servantId, isLeader },
        ip: requestIp(req),
      });
      if (target.userId) {
        await notifyApplicant(target.userId, null, `${target.classId}:${target.servantId}`, isLeader);
      }
      return jsonResponse({ success: true, isLeader });
    }

    if (action === 'remove-assignment') {
      if (!isUuid(body.servantId) || !isUuid(body.classId)) {
        return badRequest('Invalid servant or class id.');
      }
      if (body.servantId === access.servantId) {
        return forbidden('You cannot remove your own class assignment.');
      }

      const removed = await queryOne<{
        servantId: string;
        userId: string | null;
        memberName: string;
        classId: string;
        className: string;
      }>(
        `WITH candidate AS MATERIALIZED (
           SELECT s."id" AS "servantId", s."userId", s."name" AS "memberName",
                  c."id" AS "classId", c."name" AS "className",
                  (EXISTS (
                     SELECT 1 FROM "class_leaders" cl
                     WHERE cl."classId" = c."id" AND cl."servantsId" = s."id"
                   ) OR c."leadServantId" = s."id") AS "isLeader"
           FROM "servants" s
           JOIN "servants_classes" sc ON sc."servantsId" = s."id" AND sc."classesId" = $2
           JOIN "classes" c ON c."id" = sc."classesId" AND c."churchId" = $3 AND c."deletedAt" IS NULL
           LEFT JOIN "users" u ON u."id" = s."userId"
           WHERE s."id" = $1
             AND (u."role" IS NULL OR u."role" = 'servant')
             AND s."role" NOT IN ('مسؤول', 'أب كاهن')
             AND ($4::uuid[] IS NULL OR c."id" = ANY($4::uuid[]))
           FOR UPDATE OF s, c
         ),
         removed AS (
           DELETE FROM "servants_classes" sc
           USING candidate
           WHERE sc."servantsId" = candidate."servantId"
             AND sc."classesId" = candidate."classId"
             AND candidate."isLeader" = false
           RETURNING sc."servantsId" AS "servantId"
         )
         SELECT candidate."servantId", candidate."userId", candidate."memberName",
                candidate."classId", candidate."className"
         FROM candidate JOIN removed USING ("servantId")`,
        [body.servantId, body.classId, churchId, classScope],
      );
      if (!removed) {
        return notFound('The assignment was not found. Demote a Class Leader before removing an assignment.');
      }
      if (removed.userId) invalidateAccessContextCache(removed.userId);

      await recordAudit({
        actorId: access.userId,
        action: 'class_member.assignment_removed',
        entityType: 'servant_class_membership',
        entityId: removed.servantId,
        before: { classId: removed.classId, className: removed.className },
        after: { classId: null, className: null },
        ip: requestIp(req),
      });
      return jsonResponse({
        success: true,
        servantId: removed.servantId,
        classId: removed.classId,
        className: removed.className,
      });
    }

    if (action === 'transfer') {
      if (!isUuid(body.servantId) || !isUuid(body.fromClassId) || !isUuid(body.toClassId)) {
        return badRequest('بيانات نقل العضو غير صالحة');
      }
      if (body.fromClassId === body.toClassId) {
        return badRequest('اختر فصلًا مختلفًا عن الفصل الحالي');
      }

      const target = await queryOne<{
        userId: string | null;
        servantId: string;
        memberName: string;
        role: string;
        fromClassId: string;
        fromClassName: string;
        toClassId: string;
        toClassName: string;
        isLeader: boolean;
      }>(
        `SELECT s."userId", s."id" AS "servantId", s."name" AS "memberName", s."role"::text AS "role",
                c."id" AS "fromClassId", c."name" AS "fromClassName",
                tc."id" AS "toClassId", tc."name" AS "toClassName",
                EXISTS (SELECT 1 FROM "class_leaders" cl
                        WHERE cl."classId" = c."id" AND cl."servantsId" = s."id") AS "isLeader"
         FROM "servants" s
         JOIN "servants_classes" sc ON sc."servantsId" = s."id" AND sc."classesId" = $2
         JOIN "classes" c ON c."id" = sc."classesId" AND c."churchId" = $3 AND c."deletedAt" IS NULL
         JOIN "classes" tc ON tc."id" = $4 AND tc."churchId" = $3
                          AND tc."deletedAt" IS NULL AND tc."isActive" = true
         LEFT JOIN "users" u ON u."id" = s."userId"
         WHERE s."id" = $1
           AND (u."role" IS NULL OR u."role" = 'servant')
           AND s."role" NOT IN ('مسؤول', 'أب كاهن')
           AND ($5::uuid[] IS NULL OR (c."id" = ANY($5::uuid[]) AND tc."id" = ANY($5::uuid[])))
         LIMIT 1`,
        [body.servantId, body.fromClassId, churchId, body.toClassId, classScope],
      );
      if (!target) return notFound('الخادم أو الفصل غير موجود');
      if (target.isLeader) {
        return badRequest('أزل صفة قائد الفصل قبل نقل العضو إلى فصل آخر.');
      }

      const alreadyMember = await queryOne<{ present: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM "servants_classes"
           WHERE "servantsId" = $1 AND "classesId" = $2
         ) AS "present"`,
        [target.servantId, target.toClassId],
      );
      if (alreadyMember?.present) {
        return badRequest('العضو موجود بالفعل في الفصل المطلوب.');
      }

      const moved = await queryOne<{ toClassId: string }>(
        `WITH removed AS (
           DELETE FROM "servants_classes"
           WHERE "servantsId" = $1 AND "classesId" = $2
           RETURNING "servantsId"
         ),
         added AS (
           INSERT INTO "servants_classes" ("servantsId", "classesId")
           SELECT "servantsId", $3 FROM removed
           ON CONFLICT DO NOTHING
           RETURNING "classesId"
         )
         SELECT "classesId" AS "toClassId" FROM added`,
        [target.servantId, target.fromClassId, target.toClassId],
      );
      if (!moved) return notFound('تعذر نقل العضو إلى الفصل المطلوب');
      if (target.userId) invalidateAccessContextCache(target.userId);

      await recordAudit({
        actorId: access.userId,
        action: 'class_member.transferred',
        entityType: 'servant_class_membership',
        entityId: target.servantId,
        before: { classId: target.fromClassId, className: target.fromClassName },
        after: { classId: target.toClassId, className: target.toClassName },
        ip: requestIp(req),
      });
      if (target.userId) {
        await notifyApplicant(
          target.userId,
          null,
          `transfer:${target.servantId}:${target.toClassId}:${Date.now()}`,
          true,
        );
      }
      return jsonResponse({
        success: true,
        fromClassId: target.fromClassId,
        toClassId: target.toClassId,
        toClassName: target.toClassName,
      });
    }

    return badRequest('الإجراء غير صالح');
  } catch (error) {
    console.error('Manage class leadership failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحديث طلب أو تعيين قائد الفصل');
  }
}

async function notifyApplicant(
  userId: string,
  entityId: string | null,
  dedupeId: string,
  approved: boolean,
  kind: ClassRequestKind = 'leadership',
): Promise<void> {
  try {
    const isMembership = kind === 'membership';
    const title = approved
      ? isMembership
        ? 'تم اعتماد طلب الانضمام إلى الفصل'
        : 'تم اعتماد طلب قيادة الفصل'
      : isMembership
        ? 'تم تحديث طلب الانضمام إلى الفصل'
        : 'تم تحديث طلب قيادة الفصل';
    const body = approved
      ? isMembership
        ? 'تم اعتماد طلبك وأصبحت عضوًا في الفصل المحدد.'
        : 'تم اعتماد طلبك وأصبحت قائدًا للفصل المحدد.'
      : isMembership
        ? 'لم تتم الموافقة على طلب الانضمام إلى الفصل.'
        : 'لم تتم الموافقة على طلب قيادة الفصل.';
    await query(
      `INSERT INTO "notifications"
         ("id", "userId", "type", "title", "body", "entityType", "entityId", "dedupeKey", "createdAt")
       VALUES (uuid_generate_v4(), $1, 'church_announcement', $2, $3,
               'class_leadership_request', $4, $5, now())
       ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
      [
        userId,
        title,
        body,
        entityId,
        `${isMembership ? 'class-membership-result' : 'class-leadership-result'}:${dedupeId}`,
      ],
    );
  } catch (error) {
    console.error('Notify class applicant failed:', error instanceof Error ? error.name : 'UnknownError');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
