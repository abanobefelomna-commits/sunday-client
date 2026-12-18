import { withTenant } from '@/src/server/tenant/route';
import { getAuthUser, getAccessContext, canReadClass, forbiddenServiceSelection, jsonResponse, forbidden, unauthorized, serverError } from '@/src/server/middleware';
import { getAnalyticsOverview } from '@/src/server/analytics';
import { isUuid, parseDateRange, ValidationError } from '@/src/server/validation';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;

    const { searchParams } = new URL(req.url);
    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    if (classId && !canReadClass(access, classId)) return forbidden();

    const range = parseDateRange(searchParams, { defaultDays: 90, maxDays: 366 });
    const overview = await getAnalyticsOverview(access, { ...range, classId });

    return jsonResponse(overview);
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      return jsonResponse({ message: error.message }, 400);
    }
    console.error('Analytics overview error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب التحليلات');
  }
}

export const GET = withTenant(GETHandler);
