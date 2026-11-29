import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  jsonResponse,
  badRequest,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { requireSameOrigin } from '@/src/server/security';
import { isUuid, requiredText, optionalText } from '@/src/server/validation';
import {
  canSendChurchPush,
  canSendGroupPush,
  sendToChurch,
  sendToClass,
  sendToUser,
  sendToUsers,
} from '@/src/server/notifications/fcm';

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const tenant = requireTenantContext();

    const body = (await req.json().catch(() => ({}))) as {
      scope?: unknown;
      userId?: unknown;
      userIds?: unknown;
      classId?: unknown;
      title?: unknown;
      body?: unknown;
      link?: unknown;
      dedupeKey?: unknown;
      eventType?: unknown;
    };

    const scope = typeof body.scope === 'string' ? body.scope.trim().toLowerCase() : '';
    if (!['user', 'group', 'class', 'church'].includes(scope)) {
      return badRequest('نطاق الإرسال غير صالح');
    }

    let title: string;
    let messageBody: string;
    try {
      title = requiredText(body.title, 'عنوان الإشعار', 120);
      messageBody = requiredText(body.body, 'نص الإشعار', 500);
    } catch (err) {
      return badRequest(err instanceof Error ? err.message : 'بيانات الإشعار غير صالحة');
    }

    const rawLink = optionalText(body.link, 500);
    const link =
      rawLink &&
      rawLink.startsWith('/') &&
      !rawLink.startsWith('//') &&
      !rawLink.includes('\\')
        ? rawLink
        : undefined;
    const dedupeKey = optionalText(body.dedupeKey, 200) ?? undefined;
    const eventType = optionalText(body.eventType, 64) ?? 'manual_push';

    if (scope === 'user') {
      if (!isUuid(body.userId)) {
        return badRequest('معرّف المستخدم غير صالح');
      }
      // Users can send a test/self push to themselves; sending to another user requires group-push permissions.
      if (body.userId !== auth.sub && !canSendGroupPush(access)) {
        return forbidden('ليس لديك صلاحية إرسال إشعار لمستخدم آخر');
      }
      const result = await sendToUser(
        body.userId,
        tenant.churchId,
        { title, body: messageBody, link },
        { dedupeKey, eventType },
      );
      return jsonResponse({ result });
    }

    if (scope === 'group') {
      if (!canSendGroupPush(access)) {
        return forbidden('ليس لديك صلاحية إرسال إشعارات جماعية');
      }
      if (!Array.isArray(body.userIds) || body.userIds.length === 0) {
        return badRequest('قائمة المستلمين مطلوبة');
      }
      const userIds = body.userIds.filter((id): id is string => isUuid(id)).slice(0, 500);
      if (userIds.length === 0) {
        return badRequest('لا يوجد مستلمون صالحون');
      }
      const result = await sendToUsers(
        userIds,
        tenant.churchId,
        { title, body: messageBody, link },
        access,
        { dedupeKey, eventType },
      );
      return jsonResponse({ result });
    }

    if (scope === 'class') {
      if (!isUuid(body.classId)) {
        return badRequest('معرّف الفصل غير صالح');
      }
      try {
        const result = await sendToClass(
          body.classId,
          tenant.churchId,
          { title, body: messageBody, link },
          access,
          { dedupeKey, eventType },
        );
        return jsonResponse({ result });
      } catch (err) {
        if (err instanceof Error && err.message === 'FORBIDDEN_CLASS_PUSH') {
          return forbidden('ليس لديك صلاحية إرسال إشعار لهذا الفصل');
        }
        throw err;
      }
    }

    if (!canSendChurchPush(access)) {
      return forbidden('ليس لديك صلاحية إرسال إشعار على مستوى الكنيسة');
    }

    const result = await sendToChurch(
      tenant.churchId,
      { title, body: messageBody, link },
      access,
      { dedupeKey, eventType },
    );
    return jsonResponse({ result });
  } catch (error: unknown) {
    console.error('Send push notification error:', error);
    return serverError('فشل إرسال الإشعار');
  }
}

export const POST = withTenant(POSTHandler);
