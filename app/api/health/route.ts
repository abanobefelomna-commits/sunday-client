import { NextResponse } from 'next/server';
import { platformQueryOne } from '@/src/server/platform/db';

/**
 * Lightweight keep-warm / readiness probe.
 * Performs a minimal SELECT 1 against the platform database without reading
 * or returning any tenant or personal data.
 */
export async function GET() {
  const startedAt = performance.now();
  try {
    await platformQueryOne<{ ok: number }>('SELECT 1 AS ok');
    const dbMs = Math.round(performance.now() - startedAt);
    return NextResponse.json(
      { ok: true, dbMs },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  } catch {
    return NextResponse.json(
      { ok: false },
      { status: 503, headers: { 'Cache-Control': 'no-store, max-age=0' } },
    );
  }
}
