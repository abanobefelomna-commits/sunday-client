import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { getAuthUser, jsonResponse, unauthorized, serverError } from '@/src/server/middleware';
import { getSynaxariumForDate } from '@/src/server/synaxarium';

/**
 * Today's approved Synaxarium reading for the active church.
 *
 * The Coptic day is computed in the church's timezone. Only approved content
 * is returned; when the church has not entered today's commemoration the
 * response is an explicit empty state, never generated text.
 */
async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول الأول');

    const tenant = requireTenantContext();
    const today = await getSynaxariumForDate(tenant.timezone);
    return jsonResponse(today);
  } catch (error: unknown) {
    console.error('Synaxarium today error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل السنكسار');
  }
}

export const GET = withTenant(GETHandler);
