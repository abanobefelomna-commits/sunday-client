import { withTenant } from '@/src/server/tenant/route';
import {
  getAuthUser,
  jsonResponse,
  badRequest,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import {
  getNotificationPreferences,
  updateNotificationPreferences,
  notificationPreferenceCapabilities,
  type NotificationPreferences,
} from '@/src/server/notifications';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    return jsonResponse(await getNotificationPreferences(auth.sub));
  } catch (error: unknown) {
    console.error('Get notification preferences error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب تفضيلات التنبيهات');
  }
}

const BOOLEAN_KEYS: Array<keyof NotificationPreferences> = [
  'followUpAssigned',
  'followUpOverdue',
  'followUpCompleted',
  'attendanceAlert',
  'churchCode',
  'pushEnabled',
  'newsPublished',
  'weeklyReminder',
  'classProblems',
  'synaxarium',
  'quietHoursEnabled',
];

const HOUR_KEYS: Array<keyof NotificationPreferences> = [
  'quietHoursStart',
  'quietHoursEnd',
];

async function PATCHHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const capabilities = await notificationPreferenceCapabilities();
    if (body.synaxarium !== undefined && !capabilities.synaxarium) {
      return jsonResponse(
        { code: 'NOTIFICATION_MIGRATION_REQUIRED', message: 'ميزة تذكير السنكسار تحتاج تحديث قاعدة بيانات الكنيسة (Migration 018).' },
        503,
      );
    }
    if (
      (body.quietHoursEnabled !== undefined || body.quietHoursStart !== undefined || body.quietHoursEnd !== undefined) &&
      !capabilities.quietHours
    ) {
      return jsonResponse(
        { code: 'NOTIFICATION_MIGRATION_REQUIRED', message: 'ميزة ساعات الهدوء تحتاج تحديث قاعدة بيانات الكنيسة (Migration 018).' },
        503,
      );
    }
    const patch: Partial<NotificationPreferences> = {};
    for (const key of BOOLEAN_KEYS) {
      if (body[key] !== undefined) {
        if (typeof body[key] !== 'boolean') return badRequest('قيمة التفضيل غير صالحة');
        (patch as Record<string, unknown>)[key] = body[key] as boolean;
      }
    }
    for (const key of HOUR_KEYS) {
      if (body[key] !== undefined) {
        const hour = Number(body[key]);
        if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
          return badRequest('ساعة الهدوء يجب أن تكون بين 0 و23');
        }
        (patch as Record<string, unknown>)[key] = hour;
      }
    }
    if (Object.keys(patch).length === 0) return badRequest('لا توجد تفضيلات للتحديث');

    return jsonResponse(await updateNotificationPreferences(auth.sub, patch));
  } catch (error: unknown) {
    console.error('Update notification preferences error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحديث تفضيلات التنبيهات');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
