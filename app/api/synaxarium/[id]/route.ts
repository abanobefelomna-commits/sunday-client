import { withTenant } from '@/src/server/tenant/route';
import {
  badRequest,
  forbidden,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import {
  approveSynaxariumEntry,
  archiveSynaxariumEntry,
} from '@/src/server/synaxarium';

type RouteContext = { params: Promise<{ id: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function PATCHHandler(req: Request, context: RouteContext) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول الأول');
    const access = await getAccessContext(auth);
    if (!access.privileged) return forbidden('اعتماد السنكسار متاح لمسؤول الخدمة أو أب الكاهن فقط.');

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return badRequest('معرّف غير صالح');

    const body = (await req.json().catch(() => ({}))) as { action?: unknown; note?: unknown };
    if (body.action !== 'approve') return badRequest('الإجراء غير صالح');

    const entry = await approveSynaxariumEntry(
      id,
      access.userId,
      typeof body.note === 'string' ? body.note : null,
    );
    if (!entry) return badRequest('التذكار غير موجود أو مؤرشف، أو لم يُضف له مصدر معتمد');

    return jsonResponse({ data: entry });
  } catch (error: unknown) {
    console.error('Synaxarium approve error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر اعتماد السنكسار');
  }
}

async function DELETEHandler(req: Request, context: RouteContext) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول الأول');
    const access = await getAccessContext(auth);
    if (!access.privileged) return forbidden('أرشفة السنكسار متاحة لمسؤول الخدمة أو أب الكاهن فقط.');

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return badRequest('معرّف غير صالح');

    const archived = await archiveSynaxariumEntry(id, access.userId);
    if (!archived) return badRequest('التذكار غير موجود أو مؤرشف بالفعل');
    return jsonResponse({ success: true });
  } catch (error: unknown) {
    console.error('Synaxarium archive error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر أرشفة السنكسار');
  }
}

export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
