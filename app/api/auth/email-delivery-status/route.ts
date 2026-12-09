import { connection, NextResponse } from 'next/server';
import { isEmailDeliveryActive } from '@/src/server/email';

/** Exposes only whether email delivery is available, never provider settings. */
export async function GET() {
  await connection();
  return NextResponse.json(
    { available: isEmailDeliveryActive() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
