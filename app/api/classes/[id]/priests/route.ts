import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  getAuthUser,
  getAccessContext,
  invalidateAccessContextCache,
  canReadClass,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { canManageClassPriestsForClass } from '@/src/server/access';
import { assignedClassPriests, availableClassPriests, replaceClassPriests } from '@/src/server/class-priests';
import { isUuid } from '@/src/server/validation';

async function GETHandler(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');

    const access = await getAccessContext(auth);
    if (!canReadClass(access, id)) return forbidden();
    const { churchId } = requireTenantContext();
    const cls = await queryOne<{ id: string }>(
      `SELECT "id" FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
      [id, churchId],
    );
    if (!cls) return notFound('الفصل غير موجود');

    const canManage = canManageClassPriestsForClass(access, id);
    return jsonResponse({
      assigned: await assignedClassPriests(id, churchId),
      candidates: canManage ? await availableClassPriests() : [],
      canManage,
    });
  } catch (error: unknown) {
    console.error('List class priests error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب كهنة الفصل');
  }
}

async function PUTHandler(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');

    const access = await getAccessContext(auth);
    if (!canManageClassPriestsForClass(access, id)) {
      return forbidden('تعيين الكاهن المسؤول متاح لمسؤول الخدمة فقط');
    }

    const body = (await req.json().catch(() => ({}))) as { userIds?: unknown };
    if (!Array.isArray(body.userIds)) return badRequest('قائمة الكهنة غير صالحة');
    const userIds = [...new Set(body.userIds.filter((value): value is string => isUuid(value)))];
    if (userIds.length !== body.userIds.length) return badRequest('قائمة الكهنة تحتوي على معرّف غير صالح');
    if (userIds.length > 50) return badRequest('لا يمكن تعيين أكثر من 50 كاهنًا للفصل');

    const { churchId } = requireTenantContext();
    const previousPriests = await assignedClassPriests(id, churchId);
    const result = await replaceClassPriests({ classId: id, churchId, actorId: auth.sub, userIds });
    if ('error' in result) {
      if (result.error === 'class_not_found') return notFound('الفصل غير موجود');
      return badRequest('اختر حسابات كهنة مفعّلة في نفس الكنيسة');
    }
    for (const affectedId of new Set([...previousPriests.map((p) => p.id), ...userIds])) {
      invalidateAccessContextCache(affectedId);
    }

    await recordAudit({
      actorId: auth.sub,
      action: 'class.priests.update',
      entityType: 'class',
      entityId: id,
      after: { priestIds: userIds },
      ip: requestIp(req),
    });
    return jsonResponse(result);
  } catch (error: unknown) {
    console.error('Update class priests error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حفظ كهنة الفصل');
  }
}

export const GET = withTenant(GETHandler);
export const PUT = withTenant(PUTHandler);
