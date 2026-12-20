import { NextResponse } from 'next/server';
import { runWithTenant } from '@/src/server/tenant/context';
import { listActiveTenants } from '@/src/server/tenant/resolve';
import { safeEqual } from '@/src/server/platform/crypto';
import { isPushDeliveryConfigured, pushDeps } from '@/src/server/push/runtime';
import { sendSynaxariumPush } from '@/src/server/push/service';
import { getSynaxariumForDate } from '@/src/server/synaxarium';
import { notifySynaxariumDaily } from '@/src/server/notifications';
import { formatCopticDate } from '@/app/lib/coptic-date';

export const maxDuration = 300;

/**
 * GET /api/cron/synaxarium
 *
 * Daily, authorised by `Authorization: Bearer $CRON_SECRET`. For every active
 * tenant it reads the church's own approved entry for the church-local Coptic
 * day. If no approved entry exists, nothing is sent — the job never fabricates
 * or falls back to generated content.
 *
 * Delivery is deduped by `synaxarium:<churchId>:<coptic key>` in
 * `push_delivery_logs`, so repeated or retried daily runs still yield one push per day.
 */
export async function GET(req: Request) {
  const secret = (process.env.CRON_SECRET || '').trim();
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

  if (!secret) {
    return NextResponse.json(
      { code: 'CRON_NOT_CONFIGURED', message: 'Synaxarium trigger is not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!token || !safeEqual(token, secret)) {
    return NextResponse.json(
      { code: 'UNAUTHORIZED', message: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const url = new URL(req.url);
  const rawLimit = Number.parseInt(url.searchParams.get('limit') || '', 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, rawLimit)) : 200;

  try {
    const allTenants = await listActiveTenants();
    const tenants = allTenants.slice(0, limit);
    const results: Array<{
      slug: string;
      status: string;
      sent: number;
      reason?: string;
    }> = [];

    for (const tenant of tenants) {
      try {
        const result = await runWithTenant(tenant, async () => {
          const today = await getSynaxariumForDate(tenant.timezone);
          if (!today.available || today.entries.length === 0) {
            return { status: 'skipped' as const, sent: 0, reason: 'no_approved_entry' };
          }

          const commemoration = today.entries[0];
          await notifySynaxariumDaily({
            copticKey: today.coptic.key,
            titleAr: commemoration.titleAr,
            titleEn: commemoration.titleEn,
            copticDateAr: formatCopticDate(today.coptic, 'ar'),
            copticDateEn: formatCopticDate(today.coptic, 'en'),
            summaryAr: commemoration.bodyAr,
            summaryEn: commemoration.bodyEn,
          });

          if (!isPushDeliveryConfigured()) {
            return { status: 'skipped' as const, sent: 0, reason: 'push_not_configured' };
          }

          const push = await sendSynaxariumPush(
            {
              churchId: tenant.churchId,
              copticKey: today.coptic.key,
              titleAr: commemoration.titleAr,
              copticDateAr: formatCopticDate(today.coptic, 'ar'),
              summaryAr: commemoration.bodyAr,
              timeZone: tenant.timezone,
            },
            await pushDeps(),
          );
          return { status: push.status, sent: push.sent, reason: push.reason };
        });
        results.push({ slug: tenant.slug, status: result.status, sent: result.sent, reason: result.reason });
      } catch (error: unknown) {
        console.warn(
          `[synaxarium] tenant ${tenant.slug} skipped:`,
          error instanceof Error ? error.message : 'error',
        );
        results.push({ slug: tenant.slug, status: 'failed', sent: 0, reason: 'tenant_error' });
      }
    }

    return NextResponse.json(
      {
        ok: true,
        processed: results.length,
        truncated: allTenants.length > tenants.length,
        results,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error: unknown) {
    console.error('Synaxarium cron error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { code: 'CRON_FAILED', message: 'Synaxarium run failed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
