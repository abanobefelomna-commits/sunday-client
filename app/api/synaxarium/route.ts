import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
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
  createSynaxariumEntry,
  listSynaxariumEntries,
  synaxariumAvailable,
  type SynaxariumStatus,
} from '@/src/server/synaxarium';

const STATUSES = new Set<SynaxariumStatus>(['draft', 'approved', 'archived']);

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول الأول');
    const access = await getAccessContext(auth);
    if (!access.privileged) return forbidden('إدارة السنكسار متاحة لمسؤول الخدمة أو أب الكاهن فقط.');

    const rawStatus = new URL(req.url).searchParams.get('status');
    const status = rawStatus && STATUSES.has(rawStatus as SynaxariumStatus)
      ? (rawStatus as SynaxariumStatus)
      : undefined;

    return jsonResponse({
      available: await synaxariumAvailable(),
      data: await listSynaxariumEntries({ status }),
    });
  } catch (error: unknown) {
    console.error('Synaxarium list error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل قائمة السنكسار');
  }
}

async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول الأول');
    const access = await getAccessContext(auth);
    if (!access.privileged) return forbidden('إضافة السنكسار متاحة لمسؤول الخدمة أو أب الكاهن فقط.');

    // The tenant must still be resolved so the row lands in this church's own
    // database; there is no cross-church write path.
    requireTenantContext();

    const body = (await req.json().catch(() => null)) as {
      copticMonth?: unknown;
      copticDay?: unknown;
      titleAr?: unknown;
      titleEn?: unknown;
      bodyAr?: unknown;
      bodyEn?: unknown;
      source?: unknown;
    } | null;
    if (!body) return badRequest('بيانات غير صالحة');

    const result = await createSynaxariumEntry(
      {
        copticMonth: Number(body.copticMonth),
        copticDay: Number(body.copticDay),
        titleAr: typeof body.titleAr === 'string' ? body.titleAr : '',
        titleEn: typeof body.titleEn === 'string' ? body.titleEn : null,
        bodyAr: typeof body.bodyAr === 'string' ? body.bodyAr : '',
        bodyEn: typeof body.bodyEn === 'string' ? body.bodyEn : null,
        source: typeof body.source === 'string' ? body.source : null,
      },
      access.userId,
    );
    if (!result.ok) return badRequest(result.message);

    // A new entry is always created as a draft and needs a separate approval
    // step before any member can read it.
    return jsonResponse({ data: result.entry }, 201);
  } catch (error: unknown) {
    console.error('Synaxarium create error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر إضافة السنكسار');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
