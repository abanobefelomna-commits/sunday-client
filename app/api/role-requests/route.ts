import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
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
import {
  isPendingRoleRequestOfChurch,
  listPendingRoleRequestsForChurch,
} from '@/src/server/platform/role-requests';
import { decideRoleRequest } from '@/src/server/super-admin/role-request-decisions';

/**
 * Administrator and priest requests of the signed-in priest's own church.
 * The account role stored in the church database is what counts: a servant
 * record label alone never gives approval rights.
 */
async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (access.role !== 'priest') return forbidden();

    const { churchId } = requireTenantContext();
    const requests = await listPendingRoleRequestsForChurch(churchId);
    return jsonResponse({ data: requests.filter((item) => item.tenantUserId !== user.sub) });
  } catch (error) {
    console.error('[role-requests] list failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل طلبات الأدوار الآن');
  }
}

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (access.role !== 'priest') return forbidden();

    const body = (await req.json().catch(() => null)) as { requestId?: unknown; action?: unknown } | null;
    const requestId = typeof body?.requestId === 'string' ? body.requestId : '';
    const decision =
      body?.action === 'approve' ? 'approved' : body?.action === 'reject' ? 'rejected' : null;
    if (!isUuid(requestId) || !decision) return badRequest('طلب غير صالح');

    const { churchId } = requireTenantContext();
    if (!(await isPendingRoleRequestOfChurch(requestId, churchId, user.sub))) {
      return notFound('الطلب غير موجود أو تم البت فيه');
    }

    const result = await decideRoleRequest({
      requestId,
      decision,
      actorId: `priest:${user.sub}`,
      byPriest: true,
      ip: requestIp(req),
    });
    if (!result.ok) {
      if (result.code === 'ALREADY_DECIDED') return notFound('الطلب غير موجود أو تم البت فيه');
      if (result.code === 'APPLICANT_NOT_FOUND') return notFound('حساب مقدم الطلب لم يعد موجودًا');
      return serverError('تعذر تنفيذ القرار الآن. الطلب ما زال قيد الانتظار.');
    }

    await recordAudit({
      actorId: user.sub,
      action: `role_request.${result.status}`,
      entityType: 'role_request',
      entityId: requestId,
      before: null,
      after: { status: result.status },
      ip: requestIp(req),
    });
    return jsonResponse({
      message: result.status === 'approved' ? 'تمت الموافقة على الطلب' : 'تم رفض الطلب',
    });
  } catch (error) {
    console.error('[role-requests] decision failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تنفيذ القرار الآن');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
