import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { query, queryOne } from '@/src/server/db';
import {
  badRequest,
  forbidden,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import {
  clampReminderDay,
  clampReminderHour,
  clampReminderMinute,
  isSupportedTimezone,
} from '@/src/server/push/core';
import { createPushStore } from '@/src/server/push/service';
import { isPushDeliveryConfigured } from '@/src/server/push/runtime';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');
    const access = await getAccessContext(auth);
    const tenant = requireTenantContext();
    const store = createPushStore({ query, queryOne });
    const settings = await store.getSettings(tenant.churchId);
    return jsonResponse({
      settings,
      canManage: access.privileged,
      pushConfigured: isPushDeliveryConfigured(),
      timezone: tenant.timezone,
    });
  } catch (error: unknown) {
    console.error('Get notification settings error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذّر جلب إعدادات الإشعارات');
  }
}

async function PATCHHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');
    const access = await getAccessContext(auth);
    if (!access.privileged) {
      return forbidden('تعديل موعد التذكير الأسبوعي متاح لمسؤولي الكنيسة فقط');
    }

    const limit = await rateLimitDurable(`push-settings:${auth.sub}:${getRequestIp(req)}`, 20, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return badRequest('بيانات غير صالحة');
    }

    const tenant = requireTenantContext();
    const store = createPushStore({ query, queryOne });
    const current = await store.getSettings(tenant.churchId);
    const next = { ...current };

    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') return badRequest('قيمة التفعيل غير صالحة');
      next.enabled = body.enabled;
    }
    if (body.dayOfWeek !== undefined) {
      const day = clampReminderDay(body.dayOfWeek);
      if (day === null) return badRequest('يوم التذكير غير صالح');
      next.dayOfWeek = day;
    }
    if (body.hour !== undefined) {
      const hour = clampReminderHour(body.hour);
      if (hour === null) return badRequest('ساعة التذكير غير صالحة');
      next.hour = hour;
    }
    if (body.minute !== undefined) {
      const minute = clampReminderMinute(body.minute);
      if (minute === null) return badRequest('دقيقة التذكير غير صالحة');
      next.minute = minute;
    }
    if (body.timezone !== undefined) {
      if (!isSupportedTimezone(body.timezone)) return badRequest('المنطقة الزمنية غير صالحة');
      next.timezone = body.timezone;
    }

    await store.saveSettings(tenant.churchId, next);
    return jsonResponse({ settings: next, canManage: true });
  } catch (error: unknown) {
    console.error('Update notification settings error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذّر تحديث إعدادات الإشعارات');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
