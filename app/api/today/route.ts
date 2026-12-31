import { withTenant } from '@/src/server/tenant/route';
import { getTenantContext } from '@/src/server/tenant/context';
import { loadToday } from '@/src/server/today';
import { ensureServantAttendanceSchema } from '@/src/server/servant-attendance';
import {
  getAuthUser,
  getAccessContext,
  canReadServantAttendance,
  forbiddenServiceSelection,
  isClassLeaderAccess,
  jsonResponse,
  forbidden,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { readScopeClassIds, servantAttendanceClassScope } from '@/src/server/access';

const EMPTY_SUMMARY = { present: 0, absent: 0, late: 0, excused: 0, recorded: 0 };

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

    const tenant = getTenantContext();
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: tenant?.timezone || 'Africa/Cairo',
    }).format(new Date());
    const churchId = tenant?.churchId ?? null;

    const includeAttendance = allowed('attendance.read');
    const scope = readScopeClassIds(access);
    const servantScope = servantAttendanceClassScope(access);
    // Reuse the canonical servant-attendance read rule: church-wide managers,
    // class leaders, and accounts with attendance.read or servants.read.
    const canReadServantSummary =
      canReadServantAttendance(access, null) ||
      isClassLeaderAccess(access) ||
      permissions.includes('attendance.read') ||
      permissions.includes('servants.read');

    const childScopeEmpty = scope !== null && scope.length === 0;
    const servantScopeEmpty =
      !canReadServantSummary || (servantScope !== null && servantScope.length === 0);
    if (childScopeEmpty && servantScopeEmpty) {
      return jsonResponse({
        today,
        absent: [],
        followUps: [],
        birthdays: [],
        attendanceSummary: includeAttendance ? EMPTY_SUMMARY : null,
        todayAbsent: [],
        servantAttendanceSummary: canReadServantSummary ? EMPTY_SUMMARY : null,
        todayAbsentServants: [],
      });
    }

    const shouldQueryServants =
      canReadServantSummary &&
      (servantScope === null || servantScope.length > 0) &&
      Boolean(churchId);
    if (shouldQueryServants && churchId) {
      await ensureServantAttendanceSchema(churchId);
    }

    const result = await loadToday(scope, today, {
      attendance: includeAttendance,
      followUps: allowed('followups.read'),
      servantAttendance: shouldQueryServants,
      servantScope,
      churchId,
    });

    return jsonResponse({
      today,
      absent: result.absent,
      followUps: result.followUps,
      birthdays: result.birthdays,
      attendanceSummary: result.attendanceSummary,
      todayAbsent: result.todayAbsent,
      servantAttendanceSummary: canReadServantSummary
        ? (result.servantAttendanceSummary ?? EMPTY_SUMMARY)
        : null,
      todayAbsentServants: shouldQueryServants ? result.todayAbsentServants : [],
    });
  } catch (error) {
    console.error('[today] failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحميل شاشة النهارده');
  }
}

export const GET = withTenant(GETHandler);
