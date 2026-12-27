import { withTenant } from '@/src/server/tenant/route';
import { getTenantContext } from '@/src/server/tenant/context';
import { loadToday } from '@/src/server/today';
import {
  getAuthUser,
  getAccessContext,
  forbiddenServiceSelection,
  jsonResponse,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { readScopeClassIds } from '@/src/server/access';

/** What a servant needs today, limited to the classes they may read. */
async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    // Accounts from before role permissions have none recorded and keep access.
    const permissions = access.permissions ?? [];
    const allowed = (code: string) => permissions.length === 0 || permissions.includes(code);
    if (!allowed('children.read')) return forbidden();

    const scope = readScopeClassIds(access);
    if (scope !== null && scope.length === 0) {
      return jsonResponse({ absent: [], followUps: [], birthdays: [] });
    }

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: getTenantContext()?.timezone || 'Africa/Cairo',
    }).format(new Date());

    const { absent, followUps, birthdays } = await loadToday(scope, today, {
      attendance: allowed('attendance.read'),
      followUps: allowed('followups.read'),
    });

    return jsonResponse({ today, absent, followUps, birthdays });
  } catch (error) {
    console.error('[today] failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل شاشة النهارده');
  }
}

export const GET = withTenant(GETHandler);
