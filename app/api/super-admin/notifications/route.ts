import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  listSuperAdminNotifications,
  markSuperAdminNotificationsRead,
} from '@/src/server/platform/super-admin-notifications';
import { requireSameOrigin } from '@/src/server/security';

const NO_STORE = { 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache' };

export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const limit = Number(searchParams.get('limit') || 20);
    const result = await listSuperAdminNotifications(Number.isFinite(limit) ? limit : 20);
    return applySuperAdminRefreshCookies(
      NextResponse.json(result, { headers: NO_STORE }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error(
      'Super Admin notifications failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json({ code: 'NOTIFICATIONS_UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  }
}

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json().catch(() => null) as { id?: unknown } | null;
    const id = body && typeof body.id === 'string' ? body.id.trim() : null;
    if (id && !/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ code: 'INVALID_NOTIFICATION_ID' }, { status: 400, headers: NO_STORE });
    }
    const updated = await markSuperAdminNotificationsRead(id);
    return applySuperAdminRefreshCookies(
      NextResponse.json({ success: true, updated }, { headers: NO_STORE }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error(
      'Super Admin notifications update failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json({ code: 'NOTIFICATIONS_UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  }
}
