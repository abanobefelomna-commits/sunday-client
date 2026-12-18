import { NextResponse } from 'next/server';
import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAccessContext,
  getAuthUser,
  badRequest,
  forbidden,
  jsonResponse,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { query, queryOne } from '@/src/server/db';
import { recordAudit, requestIp } from '@/src/server/audit';
import { isUuid } from '@/src/server/validation';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';
import {
  ClassLeaderInvitationUnavailableError,
  getClassLeaderInvitationCode,
  issueClassLeaderInvitation,
  listClassLeaderInvitations,
  revokeClassLeaderInvitation,
} from '@/src/server/platform/class-leader-invitations';
import { classLeaderInvitationCodesAvailable } from '@/src/server/platform/registration-codes';
import { isClassInServiceScope, isServiceScopedAccess } from '@/src/server/access';

const NO_STORE = { 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache' };

function canManageMembership(access: { role: string; servantRole: string | null }): boolean {
  return (
    access.role === 'admin' ||
    access.role === 'priest' ||
    access.servantRole === 'مسؤول' ||
    access.servantRole === 'أب كاهن'
  );
}

async function tenantSupportsClassLeaders(): Promise<boolean> {
  const row = await queryOne<{ present: boolean }>(
    `SELECT to_regclass('class_leaders') IS NOT NULL AS "present"`,
  );
  return Boolean(row?.present);
}

async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageMembership(access)) return forbidden();

    const { churchId } = requireTenantContext();
    const classScope = isServiceScopedAccess(access) ? access.classIds : null;
    const requestedCodeId = new URL(req.url).searchParams.get('codeId');
    if (requestedCodeId !== null) {
      if (!isUuid(requestedCodeId)) return badRequest('Invalid invitation id.');
      const record = await getClassLeaderInvitationCode({ churchId, codeId: requestedCodeId });
      if (!record) return notFound('The invitation is no longer valid or belongs to another church.');
      return NextResponse.json({ data: record }, { headers: NO_STORE });
    }

    const [ready, platformReady, classes, invitations] = await Promise.all([
      tenantSupportsClassLeaders(),
      classLeaderInvitationCodesAvailable(),
      query<{ id: string; name: string; grade: string }>(
        `SELECT "id", "name", "grade"::text AS "grade"
         FROM "classes"
         WHERE "churchId" = $1 AND "deletedAt" IS NULL AND "isActive" = true
           AND ($2::uuid[] IS NULL OR "id" = ANY($2::uuid[]))
         ORDER BY "sortOrder" ASC, "name" ASC`,
        [churchId, classScope],
      ),
      listClassLeaderInvitations(churchId),
    ]);

    return NextResponse.json(
      {
        ready: ready && platformReady,
        classes,
        data: invitations,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error('List Class Leader invitations failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب دعوات قيادة الفصول');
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

    if (!(await tenantSupportsClassLeaders()) || !(await classLeaderInvitationCodesAvailable())) {
      return NextResponse.json(
        {
          code: 'CLASS_LEADER_INVITATION_UNAVAILABLE',
          message: 'Class Leader invitations require the pending platform and church schema upgrades.',
        },
        { status: 503, headers: NO_STORE },
      );
    }

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || !isUuid(body.classId)) return badRequest('الفصل المحدد غير صالح');

    const { churchId } = requireTenantContext();
    const target = await queryOne<{ id: string; name: string; grade: string }>(
      `SELECT "id", "name", "grade"::text AS "grade"
       FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL AND "isActive" = true
       LIMIT 1`,
      [body.classId, churchId],
    );
    if (!target) return notFound('الفصل غير موجود');
    if (!isClassInServiceScope(access, target.id)) {
      return forbidden('الفصل خارج نطاق خدمتك');
    }

    const rawHours = body.expiresInHours === undefined ? 24 : Number(body.expiresInHours);
    const invitation = await issueClassLeaderInvitation({
      churchId,
      classId: target.id,
      className: target.name,
      createdBy: access.userId,
      ip: getRequestIp(req),
      expiresInHours: rawHours,
    });

    await recordAudit({
      actorId: access.userId,
      action: 'class_leader_invitation.issued',
      entityType: 'class_leader_invitation',
      entityId: invitation.codeId,
      ip: requestIp(req),
      after: { classId: target.id, className: target.name, maxUses: 1 },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          codeId: invitation.codeId,
          code: invitation.code,
          className: invitation.className,
          expiresAt: invitation.expiresAt,
          maxUses: 1,
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof ClassLeaderInvitationUnavailableError) {
      return NextResponse.json(
        { code: error.code, message: error.message },
        { status: 503, headers: NO_STORE },
      );
    }
    if (error instanceof RangeError) {
      return badRequest(error.message);
    }
    console.error('Issue Class Leader invitation failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر إنشاء دعوة قائد الفصل');
  }
}

async function DELETEHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageMembership(access)) return forbidden();

    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || !isUuid(body.codeId)) return badRequest('معرّف الدعوة غير صالح');

    const { churchId } = requireTenantContext();
    const revoked = await revokeClassLeaderInvitation({
      churchId,
      codeId: body.codeId,
      actorId: access.userId,
      ip: getRequestIp(req),
    });
    if (!revoked) return notFound('الدعوة غير موجودة أو تم إبطالها مسبقًا');

    await recordAudit({
      actorId: access.userId,
      action: 'class_leader_invitation.revoked',
      entityType: 'class_leader_invitation',
      entityId: body.codeId,
      ip: requestIp(req),
    });
    return jsonResponse({ success: true });
  } catch (error) {
    console.error('Revoke Class Leader invitation failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر إبطال دعوة قائد الفصل');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
export const DELETE = withTenant(DELETEHandler);
