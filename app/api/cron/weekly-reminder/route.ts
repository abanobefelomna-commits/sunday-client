import { NextResponse } from 'next/server';
import { runWithTenant } from '@/src/server/tenant/context';
import { listActiveTenants } from '@/src/server/tenant/resolve';
import { safeEqual } from '@/src/server/platform/crypto';
import { isPushDeliveryConfigured, pushDeps } from '@/src/server/push/runtime';
import { sendWeeklyReminder } from '@/src/server/push/service';
import { mapWithConcurrency } from '@/src/server/concurrency';

export const maxDuration = 300;

/**
 * GET /api/cron/weekly-reminder
 *
 * Triggered daily at 16:00 UTC by Vercel Cron
 * (`vercel.json`: `"schedule": "0 16 * * *"`) with
 * `Authorization: Bearer $CRON_SECRET`. Every tenant is evaluated in its own
 * AsyncLocalStorage context and in its own timezone; `push_delivery_logs`
 * dedupe (`weekly:<churchId>:<local date>`) makes repeated invocations a
 * no-op, so a retry still produces exactly one reminder per church per local
 * day.
 */
export async function GET(req: Request) {
  const secret = (process.env.CRON_SECRET || '').trim();
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

  if (!secret) {
    return NextResponse.json(
      { code: 'CRON_NOT_CONFIGURED', message: 'Weekly reminder trigger is not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!token || !safeEqual(token, secret)) {
    return NextResponse.json(
      { code: 'UNAUTHORIZED', message: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!isPushDeliveryConfigured()) {
    return NextResponse.json(
      { code: 'PUSH_NOT_CONFIGURED', message: 'Firebase Admin is not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const url = new URL(req.url);
  const rawLimit = Number.parseInt(url.searchParams.get('limit') || '', 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, rawLimit)) : 200;

  const startedAt = Date.now();
  try {
    const allTenants = await listActiveTenants();
    const tenants = allTenants.slice(0, limit);
    const results: Array<{
      slug: string;
      status: string;
      sent: number;
      failed: number;
      reason?: string;
    }> = [];

    // Several churches at a time, and stop starting new ones before the
    // function limit. Delivery is deduplicated per church per local day, so a
    // second invocation only picks up the churches that were skipped.
    const { skipped } = await mapWithConcurrency(
      tenants,
      4,
      async (tenant) => {
        try {
          const result = await runWithTenant(tenant, async () =>
            sendWeeklyReminder({ churchId: tenant.churchId }, await pushDeps()),
          );
          results.push({
            slug: tenant.slug,
            status: result.status,
            sent: result.sent,
            failed: result.failed,
            reason: result.reason,
          });
        } catch (error) {
          // One broken tenant must not stop the rest; no user data is logged.
          console.warn(`[weekly-reminder] tenant ${tenant.slug} skipped:`, error instanceof Error ? error.message : 'error');
          results.push({ slug: tenant.slug, status: 'failed', sent: 0, failed: 0, reason: 'tenant_error' });
        }
      },
      startedAt + 240_000,
    );
    for (const tenant of skipped) {
      results.push({ slug: tenant.slug, status: 'skipped', sent: 0, failed: 0, reason: 'time_budget' });
    }

    return NextResponse.json(
      {
        ok: true,
        processed: results.length,
        truncated: allTenants.length > tenants.length || skipped.length > 0,
        sent: results.filter((row) => row.status === 'sent' || row.status === 'partial').length,
        results,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error: unknown) {
    console.error('Weekly reminder cron error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { code: 'CRON_FAILED', message: 'Weekly reminder run failed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
