import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  jsonResponse,
  badRequest,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { requireSameOrigin } from '@/src/server/security';
import {
  isValidFcmTokenFormat,
  listUserDevices,
  normalizePlatform,
  registerDeviceToken,
  unregisterDeviceToken,
} from '@/src/server/notifications/fcm';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const tenant = requireTenantContext();

    const devices = await listUserDevices({
      userId: auth.sub,
      churchId: tenant.churchId,
    });

    return jsonResponse({ data: devices });
  } catch (error: unknown) {
    console.error('List device tokens error:', error);
    return serverError('فشل جلب الأجهزة المسجلة');
  }
}

async function upsertHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const tenant = requireTenantContext();

    const body = (await req.json().catch(() => ({}))) as {
      token?: unknown;
      deviceId?: unknown;
      platform?: unknown;
    };

    if (!isValidFcmTokenFormat(body.token)) {
      return badRequest('رمز الإشعارات (FCM token) غير صالح');
    }

    const platform = normalizePlatform(body.platform);
    if (!platform) {
      return badRequest('نوع المنصة غير صالح');
    }

    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 128)
        : null;

    const record = await registerDeviceToken({
      userId: auth.sub,
      churchId: tenant.churchId,
      token: body.token,
      deviceId,
      platform,
    });

    return jsonResponse({
      id: record.id,
      deviceId: record.deviceId,
      platform: record.platform,
      updatedAt: record.updatedAt,
    });
  } catch (error: unknown) {
    console.error('Register device token error:', error);
    return serverError('فشل تسجيل رمز الإشعارات');
  }
}

async function DELETEHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const tenant = requireTenantContext();

    const body = (await req.json().catch(() => ({}))) as {
      token?: unknown;
    };

    if (!isValidFcmTokenFormat(body.token)) {
      return badRequest('رمز الإشعارات (FCM token) غير صالح');
    }

    const removed = await unregisterDeviceToken({
      userId: auth.sub,
      churchId: tenant.churchId,
      token: body.token,
    });

    return jsonResponse({ removed });
  } catch (error: unknown) {
    console.error('Unregister device token error:', error);
    return serverError('فشل إلغاء تسجيل رمز الإشعارات');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(upsertHandler);
export const PUT = withTenant(upsertHandler);
export const DELETE = withTenant(DELETEHandler);
