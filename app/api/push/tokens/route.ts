import { NextResponse } from 'next/server';
import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { query, queryOne } from '@/src/server/db';
import {
  badRequest,
  getAuthUser,
  jsonResponse,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { verifyAppCheckRequest } from '@/src/server/push/app-check';
import { isValidFcmTokenFormat, normalizePlatform } from '@/src/server/push/core';
import { createPushStore } from '@/src/server/push/service';

const APP_CHECK_MESSAGES: Record<string, string> = {
  APP_CHECK_REQUIRED: 'تعذّر التحقق من التطبيق. حدّث الصفحة وحاول مرة أخرى.',
  APP_CHECK_INVALID: 'تعذّر التحقق من التطبيق. حدّث الصفحة وحاول مرة أخرى.',
  APP_CHECK_NOT_CONFIGURED: 'خدمة التحقق من التطبيق غير مهيأة على الخادم.',
};

function appCheckFailure(status: number, code?: string) {
  return NextResponse.json(
    { code, message: (code && APP_CHECK_MESSAGES[code]) || 'تعذّر التحقق من الطلب.' },
    { status },
  );
}

async function POSTHandler(req: Request) {
  const check = await verifyAppCheckRequest(req);
  if (!check.ok) return appCheckFailure(check.status ?? 401, check.code);

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const limit = await rateLimitDurable(`push-register:${auth.sub}:${getRequestIp(req)}`, 30, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    let body: { token?: unknown; platform?: unknown; deviceId?: unknown };
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات غير صالحة');
    }

    if (!isValidFcmTokenFormat(body.token)) {
      return badRequest('رمز الجهاز غير صالح');
    }
    const platform = normalizePlatform(body.platform);
    if (!platform) return badRequest('نوع الجهاز غير مدعوم');

    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim().length > 0
        ? body.deviceId.trim().slice(0, 120)
        : null;

    const tenant = requireTenantContext();
    const store = createPushStore({ query, queryOne });
    await store.registerToken({
      userId: auth.sub,
      churchId: tenant.churchId,
      token: body.token.trim(),
      platform,
      deviceId,
    });
    return jsonResponse({ ok: true });
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (pgCode === '42P01') {
      console.error('[push] Register push token failed: push_device_tokens table missing (apply tenant migration 014).');
      return NextResponse.json(
        { code: 'PUSH_SCHEMA_NOT_READY', message: 'خدمة الإشعارات قيد التجهيز على الخادم.' },
        { status: 503 },
      );
    }
    console.error('[push] Register push token error:', pgCode || (error instanceof Error ? error.name : 'unknown'));
    return serverError('تعذّر تسجيل الجهاز للإشعارات');
  }
}

async function DELETEHandler(req: Request) {
  const check = await verifyAppCheckRequest(req);
  if (!check.ok) return appCheckFailure(check.status ?? 401, check.code);

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const limit = await rateLimitDurable(`push-unregister:${auth.sub}:${getRequestIp(req)}`, 30, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    let body: { token?: unknown };
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات غير صالحة');
    }
    if (!isValidFcmTokenFormat(body.token)) {
      return badRequest('رمز الجهاز غير صالح');
    }

    const store = createPushStore({ query, queryOne });
    const removed = await store.removeToken(auth.sub, body.token.trim());
    return jsonResponse({ ok: true, removed });
  } catch (error: unknown) {
    console.error('Unregister push token error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذّر إلغاء تسجيل الجهاز');
  }
}

export const POST = withTenant(POSTHandler);
export const DELETE = withTenant(DELETEHandler);
