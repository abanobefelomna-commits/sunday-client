import { NextResponse } from 'next/server';
import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  jsonResponse,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { verifyAppCheckRequest } from '@/src/server/push/app-check';
import { isPushDeliveryConfigured, pushDeps } from '@/src/server/push/runtime';
import { sendTestPush } from '@/src/server/push/service';

/**
 * POST /api/push/test — send a single test notification to the caller's own
 * registered devices. It never targets another user, and the minute-level
 * dedupe key keeps repeated taps from spamming a phone.
 */
async function POSTHandler(req: Request) {
  const check = await verifyAppCheckRequest(req);
  if (!check.ok) {
    return NextResponse.json(
      { code: check.code, message: 'تعذّر التحقق من التطبيق.' },
      { status: check.status ?? 401 },
    );
  }

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const limit = await rateLimitDurable(`push-test:${auth.sub}:${getRequestIp(req)}`, 3, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    if (!isPushDeliveryConfigured()) {
      return NextResponse.json(
        { code: 'PUSH_NOT_CONFIGURED', message: 'إرسال الإشعارات غير مهيأ على الخادم بعد.' },
        { status: 503 },
      );
    }

    const tenant = requireTenantContext();
    const result = await sendTestPush(
      { churchId: tenant.churchId, userId: auth.sub },
      await pushDeps(),
    );

    if (result.status === 'skipped' && result.reason === 'no_tokens') {
      return jsonResponse({
        ok: false,
        code: 'NO_DEVICE',
        message: 'لم يُسجَّل أي جهاز لهذا الحساب بعد. فعّل الإشعارات على هذا الجهاز أولًا.',
      });
    }
    if (result.status === 'skipped' && result.reason === 'duplicate') {
      return jsonResponse({ ok: false, code: 'TOO_SOON', message: 'أُرسل إشعار تجريبي للتو.' });
    }

    return jsonResponse({ ok: result.sent > 0, sent: result.sent, failed: result.failed });
  } catch (error: unknown) {
    console.error('Send test push error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذّر إرسال الإشعار التجريبي');
  }
}

export const POST = withTenant(POSTHandler);
